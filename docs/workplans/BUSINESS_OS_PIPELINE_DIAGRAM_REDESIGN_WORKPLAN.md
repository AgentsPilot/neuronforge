# Workplan: Business OS Pipeline Diagram Redesign ("the customer journey")

> **Last Updated**: 2026-12-13

**Developer:** Dev
**Requirement:** approved mockups `Full.dc.html` (desktop) and `FullMobile.dc.html` (mobile), session scratchpad `pipeline-canvas/project/`
**Branch:** `feature/bos-pipeline-diagram-redesign`
**Date:** 2026-12-13
**Status:** Code Complete (not compiled or tested, per the standing rule: no tsc, build or jest unless asked)

## Overview

The dashboard's pipeline diagram is re-laid out as the approved "המסע של הלקוחות שלך" card, as a **redesign of the existing components**, not new architecture: `FunnelMap` renders the new stage cards, arrows, marker and two-month bar; `FunnelDrawer` renders the new detail card; `LiveDashboard` builds the content from the data the dashboard already loads. The counting bugs are fixed in `stageFlow.ts` (new pure helpers, existing functions untouched) and in the stats route that feeds the card. No new route, no new repository, no migration, no LLM call, no detector touched. Accounts with no CRM stages get the new card too, drawn from their existing data (bookings and completions, with their old connector labels): **the user's decision on 2026-12-13, "New look for all"** (SA comment 2). They do not get the old station icons, flow tracks, legend or ghost.

Scope: Part 1 (pipeline diagram) only. The channels section (`ChannelSourcesSection`) is a separate developer's work and is not touched here.

---

## Table of Contents

1. [Decisions (taken by default)](#1-decisions-taken-by-default)
2. [Bugs fixed, and where](#2-bugs-fixed-and-where)
3. [Data contract](#3-data-contract)
4. [What changed, file by file](#4-what-changed-file-by-file)
5. [What could not come from existing data](#5-what-could-not-come-from-existing-data)
6. [Task list](#6-task-list)
7. [Test plan](#7-test-plan)
8. [Risks](#8-risks)
9. [SA Review Notes / QA Testing Report / Commit Info](#9-sa-review-notes)
10. [Change History](#change-history)

---

## 1. Decisions (taken by default)

The user did not answer the open decisions; these defaults were set by the coordinator on 2026-12-13 and are implemented as written.

| # | Decision | Implemented as |
|---|---|---|
| D1 | Two-month bar | Excludes arrivals from the last 7 days; a small note says how many are not counted yet |
| D2 | Middle-stage follow-up | Reuses the booking-link email (same route, same template) |
| D3 | Already-invited people | Get one reminder (`reminder: true`, the service's existing `booking_link_chase` claim), then are skipped |
| D4 | Automatic lead chaser on | The card says so; the button writes only to people who have had no link |
| D5 | Tips strip | Dropped on the journey card, except the "before you publish" tip |
| D6 | Clients card | Shows open meetings in the next 7 days; its button opens contacts filtered to that stage |
| D7 | Lost / archived stages | Not drawn as cards; "עזבו" appears in the bar only when someone really left |
| D8 | Accounts with no CRM stages | **User's decision (2026-12-13): "New look for all".** The new `FunnelMap` draws them too, from their existing data; no separate old-markup branch |

---

## 2. Bugs fixed, and where

| # | Bug | Fix |
|---|---|---|
| B1 | "6 נשרו" for people still in the stage | Marker reads "{n} עוד לא קבעו פגישה" and counts only people still in the first stage 7+ days (`computeEntryCohort`). "Left" is only a lost/archived stage |
| B2 | Marker drawer buckets summed to 7, title 6 | Each card's title, wait bar and names come from one list: the stage census for stage cards, `still_waiting_people` + `still_waiting_wait` for the marker |
| B3 | Stuck tip "44 ימים" (average across stages) | Stage chip uses the oldest unhandled person's own days; the stuck tip is no longer shown on the journey card (D5). Detector unchanged |
| B4 | Oldest wait off by one | `daysInStage`: calendar days on `user_preferences.timezone` (UTC when NULL), replacing `floor(elapsed / 24h)` in the stats route |
| B5 | Empty stages / connectors opened nothing | Every stage card opens a detail card, including empty ones; arrows are decorative |
| B6 | 0 visits not flagged | First card raises an issue when reachable with 0 visits and 0 Google calls, or when not reachable at all |
| B7 | Clients labelled "ממתינים" | Copy is chosen by `stage_type`; client and past-client cards never say waiting |
| B8 | Mixed windows | Every number carries its window ("כרגע", "30 הימים האחרונים", "בחודשיים האחרונים") |
| B9 | Hardcoded "40 people" ghost | The dashboard no longer builds or passes the ghost |
| B10 | Drawer button only opened contacts | One real action per card (section 4); stage-scoped contacts via `?stage=` |

---

## 3. Data contract

| UI element | Source | Window |
|---|---|---|
| First card number, Google calls | `funnelStats.found` / `offSiteActions` (channel-insights, already loaded) | 30 days |
| Stage card number, wait bar | `pipeline_stages[].count` / `.waiting` (stats route census of `crm_contacts.stage, stage_entered_at`) | now |
| Stage chip, "דורש אותך" | `waiting` + `people[].sent`: unhandled people at 14+ days | now |
| Names | `pipeline_stages[].people` (new, from the same census rows; capped at 50, longest first) | now |
| `sent` (handled label) | `crm_activities` `booking_link_sent` / `booking_link_chase` dated after `stage_entered_at`, via existing `crmActivityRepository.answerActivitiesFor` | since this stage |
| `invited_ever` / `reminded_ever` (what the button may send) | the same read, no date filter: the service's claims are per contact for good | ever |
| Marker + its card | `pipeline_stages[first].cohort.still_waiting`, `still_waiting_people`, `still_waiting_wait` (`computeEntryCohort` over the already-read `business_events` + census) | 60 days, days now |
| Two-month bar | `cohort` parts: became clients, on the way, still waiting, left (sum = arrived minus too new) | 60 days |
| "עברו ישר" note | `cohort.direct_to_client` when a stage sits between first and client | 60 days |
| Clients chip | `scheduling.appointments_next_7d` (new; `upcomingAppointments` with an end bound) | next 7 days |
| Count pill | number of stage cards with `issue` | now |
| Chaser line | `handlers.lead_enquiry.handler` (already passed to the dashboard) | n/a |

---

## 4. What changed, file by file

| File | Change |
|---|---|
| `lib/business-os/insight/stageFlow.ts` | Additive: `dayKeyInZone`, `daysInStage`, `waitBuckets`, `entryStageOf`, `computeEntryCohort` (+ types). `computeStageFlow` and parsers untouched, so the detector is unchanged |
| `app/api/business-os/stats/route.ts` | Day counts via `daysInStage` (owner zone, one `findTimezone` read); new `people`, `cohort` on pipeline stages; `scheduling.appointments_next_7d`. Existing fields unchanged |
| `lib/scheduling/appointmentFacts.ts` | `upcomingAppointments` takes an optional end bound; existing callers unchanged |
| `app/api/crm/contacts/[id]/send-booking-link/route.ts` | Zod gains optional `reminder` (D3); passed to the existing service |
| `components/business-os/insight/FunnelMap.tsx` | Re-laid out as the journey: header + pill, stage cards (step, number, window, chip, flag), arrows, people marker, two-month bar; phone stack. Props and exports kept; new props optional |
| `components/business-os/insight/FunnelDrawer.tsx` | Optional `tone`, `wait`, `who`, `note` sections; old content renders as before |
| `components/business-os/insight/JourneySendConfirm.tsx` | New, small: the preview before send (email wording from the template's own dictionary, recipients, consequence above the button), then posts to the existing route per person |
| `components/business-os/insight/LiveDashboard.tsx` | `journeyView` memo builds stations, gaps, details and recipients; render switch (journey content when stages exist; otherwise the same new `FunnelMap` with the old stations, gaps and drawer content, per D8); ghost removed; tips strip limited (D5). `funnelNodes`, `funnelStations`, `funnelGaps`, `tips`, `gapDrawer` kept |
| `app/business-os/page.tsx` | `meetingsNext7d` into `funnelStats`; actions `view_stage:`, `open_contact:`, `refresh_dashboard` |
| `app/business-os/crm/page.tsx` | Reads `?stage=` once, lists that stage's contacts (the contacts route already filters by `stage`), with a "show all" link |
| `lib/business-os/translations/{he,en,es}.ts` | `jcard.*` keys (new namespace; `journey.*` is the timeline's) and `crm.stage_filter.*`. No em dash |
| `lib/business-os/insight/__tests__/journeyCohort.test.ts` | New unit tests (section 7) |

`console.*` in touched files: 0 in each.

---

## 5. What could not come from existing data

| Need | Minimum added |
|---|---|
| Names per bucket and for the marker | `people` / `still_waiting_people` from rows the stats route already reads (no new query) |
| Who was already written to (so the card stops asking) | One read through the existing `answerActivitiesFor` |
| Meetings in the next 7 days | One `upcomingAppointments` call with an end bound |
| Owner timezone for day counts | One `findTimezone` read |
| Preview: business name | Not on the dashboard; the preview marks where the server fills it in |

---

## 6. Task list

- ✅ Pure helpers in `stageFlow.ts` (cohort partition, calendar days, buckets)
- ✅ Stats route: owner-zone days, people, cohort, handled flags, 7-day meetings
- ✅ `upcomingAppointments` end bound
- ✅ Send route: optional `reminder`
- ✅ `FunnelMap` re-layout (desktop row, phone stack, marker, bar)
- ✅ `FunnelDrawer` wait bar, names, tone, note
- ✅ `JourneySendConfirm` preview and per-person send
- ✅ `LiveDashboard` journey memo, render switch, D5 tips, ghost removed
- ✅ Dashboard page actions; CRM `?stage=` filter
- ✅ Strings in he / en / es
- ✅ Unit tests for the new counting
- ✅ SA code review (changes required, see §9)
- ✅ SA fix 1: button follows the ever claims (`invited_ever` / `reminded_ever`); `sent` kept for the handled label only
- ✅ SA optional: 7-day meetings and timezone read in parallel; focus moves into the send preview; name buttons 44px on phones; "show all" clears `?stage=` from the URL; stale `waiting` comment updated
- ⬜ SA optional not done: restricting the preview to the booking-invite strings (they live in one exported object, so it means splitting the email dictionary; not trivial); one cached formatter per zone in `dayKeyInZone`; a service guard against a first-ever "reminder" (the UI never sends one)
- ✅ SA comment 2 settled by the user: new look for all (D8); workplan corrected
- ✅ QA fix (Medium): "handled" matches the button (`isHandled`: sent since this stage, or ever reminded, or ever invited while the chaser is on), so the flag, the marker and the pill drop for people the button cannot reach
- ✅ QA cheap fixes: D8 comment in `LiveDashboard`; name buttons 44px up to the 700px breakpoint; CRM "show all" 44px on phones and the stage label from `localizeStageLabel`, as on the dashboard; an all-reminder list says "שליחת תזכורת" (new `jcard.action.reminder.*` in he/en/es)
- ⬜ Run `npm test -- lib/business-os/insight components/business-os` and the build (when the user asks)
- ⬜ Manual QA, desktop and phone (section 7)

---

## 7. Test plan

**Unit** (`journeyCohort.test.ts`, written, not run): the mockup account yields 9 counted, 3 clients, 6 waiting, 1 too new, 3 direct; parts always sum to `arrived` (fixed cases + 25 generated mixes); marker list length = count and its buckets = 0/1/5; lost counts as left, never waiting; forward-and-back counts by current stage; deleted contact leaves; window respected; calendar-day vs 24-hour case in Asia/Jerusalem; NULL and unknown zone read UTC.

**Existing tests:** no expectation was changed. Guards checked by reading: `funnelSaysWhyItIsQuiet` (gap labels and tips memo kept), `offSiteDemandIsItsOwnNumber` (`station.sub`, `awaitingSite`, memo deps kept), `theFunnelDrawerReadsInBothThemes` and `everyPressableWearsOneColour` (no hex backgrounds or dark ink added; one orb gradient kept), `ownerPressAndDeferral5b` (send route still `sender: 'owner'` and `jobForNeedsYouAction`), `stageFlow.test.ts` / `funnelGap.test.ts` / `pickLeak.test.ts` (functions untouched).

**Manual QA** (test account and test addresses only; localhost writes to production and a send is a real email), desktop 1280px and phone 390px, Hebrew RTL, dark and light:
1. Header, pill, stage cards with window labels, marker, two-month bar; numbers match a direct count.
2. Every stage and the marker opens a card; same press closes; another switches; empty stages open a card.
3. In each card the title, wait bar sum and names agree; a name opens the contact.
4. Send: preview shows the email and recipients; cancel sends nothing; confirm reports each row; the card stops flagging those people after the refresh and after a reload.
5. A person invited in an earlier stage is offered the one reminder, not a second invitation; once reminded they drop out of the button's count.
6. Chaser on: the line shows and the button skips invited people.
7. Clients card opens the contacts list filtered to that stage; "show all" clears it.
8. Account with no stages shows the new card with its bookings and completions (D8). Unpublished account shows "האתר עוד לא פורסם", no "40 people".
9. English and Spanish show no raw keys.

---

## 8. Risks

| Risk | Note |
|---|---|
| Not compiled or tested | Standing rule; changes were read line by line. Run the build and the tests above before shipping |
| Real emails during QA | Use a test account |
| Marker (60-day cohort) and first card (census) can show different numbers | By design; each is labelled with its window |
| Advisor's `conv_pipeline_stuck` card still quotes an average | Detector untouched; follow-up to show the per-stage max there too |
| Over 50 people in one stage | Names capped at 50 with "ועוד N"; counts and bars stay exact; unlisted people count as not yet written to |
| Preview wording vs a quote-only business | The owner's press sends with no service, so the "book" wording is what goes; preview matches that |

---

## 9. SA Review Notes

**Code Review by SA — 2026-12-13**
**Status:** 🔄 Fix Required (one correctness fix, one doc correction; the rest is clean)

Read only, per the standing rule: no tsc, build or jest was run. Existing tests judged by reading.

### What holds

- **No breakage found.** `computeStageFlow`, the parsers and the detector are byte-identical (stageFlow diff is additions only). `upcomingAppointments` gains an optional last argument; its two callers and `appointmentFacts.test.ts` are unchanged in behaviour. Stats response is additive only (`people`, `cohort`, `appointments_next_7d`); no test executes the stats GET. `FunnelMap` / `FunnelDrawer` have one caller (`LiveDashboard`) plus the `insight/index.ts` re-exports, and every exported type is kept. Guards read: `offSiteDemandIsItsOwnNumber` (`{station.sub && (`, memo deps), `funnelSaysWhyItIsQuiet`, `theFunnelDrawerReadsInBothThemes` (no hex `background:` literal, no dark ink literal), `everyPressableWearsOneColour`, `ownerPressAndDeferral5b` all still match.
- **Send route:** `reminder` is Zod-optional, passed as `=== true`; old callers send nothing and behave as before. Contact read and claims stay user-scoped in the service; `sender: 'owner'` and the job id are unchanged; one reminder ever (`booking_link_chase` claim); nothing touches money; the owner sees a preview with the consequence above the button before anything is posted, one contact at a time.
- **Stats reads:** all new reads go through repositories (`findTimezone`, `answerActivitiesFor`) or the existing `appointmentFacts` helper, each `.eq('user_id')`. Columns checked: `user_preferences.timezone`; `crm_activities.contact_id, activity_type, activity_date`. No `business_profiles.timezone`. No N+1.
- **Counting:** title, wait bar and names come from one list per card; `still_waiting_wait` buckets all still-waiting people, not only the capped list. The tests hold the partition sum, the 7-day settle, the 60-day window and the Jerusalem calendar-day case; I hand-checked the mockup case (0/1/5, 9 counted).
- i18n: 125 keys in each of he/en/es, same set; every key the code uses exists, the dynamic refusal reason falls back to `other`. No em dash. No `console.*`. Hooks: no early return before the new `useState`/`useMemo`/`useCallback`. Keys present.

### Code Review Comments
1. `app/api/business-os/stats/route.ts:2211-2216` (with `LiveDashboard.tsx` `recipientsOf`) — `sent` counts only sends **since entering this stage**, but the service's claims are **ever, per contact** (`LeadBookingLinkService.ts:318-329`). Someone invited while in the first stage and now in a middle stage (or moved back) shows as not handled. The button sends them an invite, the service answers `alreadySent`, nothing goes out, no refresh runs, and the card keeps raising them for good. D2's middle-stage follow-up therefore never reaches anyone who was already invited. **Fix:** also return what was **ever** sent (for example `invited_ever` / `reminded_ever` from the same read, without the stage-entry filter). `recipientsOf` then picks `reminder: true` when an invite was ever sent and skips anyone ever reminded. Keep "since this stage" only for the handled chip. Otherwise QA steps 4 and 5 fail for these people. — Priority: High
2. Workplan §Overview and §4 say accounts with no stages "keep the old map exactly as it was". They don't. `FunnelMap` was rewritten, so the fallback now draws the new cards with old data: no station icons, no flow tracks, no leak/watch colours or legend, and no ghost. Correct the workplan, and have TL confirm with the user that the fallback should also get the new look (this fits "a different design"). If not, keep the old markup as the no-stages branch. — Priority: Medium (doc/decision, not code)

### Optimisation Suggestions
- `stats/route.ts:1985`, `:2005`: `appointmentsNext7d` (two queries) and `findTimezone` are independent sequential awaits on an already heavy route; one `Promise.all` saves a round trip.
- `stageFlow.ts` `dayKeyInZone`: a new `Intl.DateTimeFormat` per call, twice per contact. Cache one formatter per zone and compute today's key once; on large accounts this is measurable.
- `crm/page.tsx` "show all" clears state but leaves `?stage=` in the URL, so a reload filters again. Consider `router.replace` without it.
- `JourneySendConfirm.tsx`: `role="dialog"` on an inline panel with no focus move; `role="region"` with `aria-label`, or move focus to it on open. It also pulls all of `emailTranslations` into the dashboard bundle (only `bookingInvite` is needed).
- `FunnelDrawer.tsx` name buttons are about 30px tall; 44px on phones, like the confirm buttons.
- `LiveDashboard.tsx` `PipelineStage.waiting` doc comment still argues against names on this card; one line saying the journey card now lists them (with a per-contact action) would stop the next reader from thinking it was a mistake.
- The route accepts `reminder: true` for a contact never invited, which sends a "reminder" as the first email. The UI never does this; a guard in the service (no invite claim, so send the invite) would close it.

### Scope ("not new code")
- `?stage=` filter on the CRM page: about 35 lines that pass through a filter the contacts route already has, and it is what D6/B10 point at. **Keep.**
- `JourneySendConfirm`: no new send path; it exists because a send must show the email and the consequence before the button. **Keep.**
- Nothing else is avoidable new code: the `stageFlow` helpers are where the counting fixes have to live.

### Code Approved for QA: No (fix comment 1, settle comment 2; then QA without a second SA pass unless the fix reshapes the stats response beyond adding fields)

## QA Testing Report

**QA — 2026-12-13**
**Test mode:** full
**Strategy used:** E (read-only analysis) plus in-memory reasoning over the code and the real account's facts. Standing user rule: no tsc, build, jest, dev server, and no presses that write (localhost writes to production).
**Focus:** all (counting, send flow, UI, i18n, callers, existing tests)
**Skipped:** running any test or build (user rule); clicking Send (real email). The send flow was verified by reading only.
**Input source:** prompt keywords

### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| Real account happy path (פנייה 7, ייעוץ ראשוני 1 at 95, לקוח 4, הושלם 0; cohort 9 = 3 + 6) | ✅ by reasoning | Pass | Entry card: wait bar 1/1/5 = 7, chip "6 מחכים מעל שבועיים". Middle card: chip "מחכה כבר 95 ימים", body "בשלב הזה כבר 95 ימים." Clients: meetings-in-7-days chip. הושלם: "עוד אין". Marker "6 עוד לא קבעו פגישה"; its card bar 0/1/5 (server `still_waiting_wait` via `waitBuckets`), 6 names, the 6-day contact is `too_new` (6 < `JOURNEY_SETTLE_DAYS` 7). Bar: "בחודשיים האחרונים 9 אנשים פנו אליך. 3 הפכו ללקוחות, 6 עוד לא קבעו פגישה." plus the "פנייה אחת מהשבוע האחרון עוד לא נספרת" note. The 95-day person is outside the 60-day cohort, as expected |
| Card hidden until a press; same press hides; another switches | ✅ | Pass | `pickedKey` starts null and only `handleNodeSelect` sets it (toggle `current === nodeKey ? null : nodeKey`). Drawer content is `pickedKey ? details[pickedKey] : null` |
| Every stage card opens a detail, empty ones too; arrows decorative | ✅ | Pass | `details[stage_key]` is set on every branch, including `count === 0`. Gaps with no marker/label render `aria-hidden` arrows |
| Send preview: email and who gets it | ✅ | Pass | Subject, greeting, lead-in, CTA, sign-off from `emailTranslations.bookingInvite`; a reminder note when any row is a reminder; one row per recipient; consequence line above the confirm button |
| never invited → invite; invited, not reminded → one reminder; ever reminded → skipped; chaser on → skips ever-invited | ✅ | Pass | `recipientsOf` filters `reminded_ever`, then `invited_ever && leadChaserOn`; `reminder: !!invited_ever` |
| Per-contact calls through the existing route; Zod `reminder`; user-scoped; one reminder ever | ✅ | Pass | Sequential `fetch` to `/api/crm/contacts/[id]/send-booking-link`; `reminder: z.boolean().optional()`, passed as `=== true`; service claim `booking_link_chase` / `booking_link_sent`, `sender: 'owner'` kept |
| Nothing sends without confirm; dashboard refreshes after | ✅ | Pass | `journey_send:` only opens the panel (`setSendRecipients`); `send()` only from the confirm button; `onDone` → `refresh_dashboard` → `fetchDashboardData()` only when something was sent |
| No stages (D8) | ✅ | Pass | `journeyView` is null; the new `FunnelMap` renders the old stations, gaps and `gapDrawer`; no ghost |
| All zero / empty stages | ✅ | Pass | No marker (`still_waiting > 0` gate), no bar (`counted > 0 \|\| notes`), no pill; every card opens its "empty" detail |
| Timezone day boundary | ✅ | Pass | `daysInStage` compares calendar keys on `user_preferences.timezone` (UTC when NULL or unknown); `Date.UTC` keys make DST irrelevant |
| More than 50 names | ✅ | Pass | Server caps at 50, the card lists 12 and says "ועוד N" (`total - shown`); bars use exact counts |
| he/en/es keys complete; no em dash | ✅ | Pass | 125 added keys in each, same set; every static and plural key the code uses exists; dynamic refusal reasons fall back to `other`. 0 em dashes in new strings and rendered code |
| Phone vertical layout; 44px targets | ✅ | Partial | Stack at ≤700px, cards min-height 76px, marker 44px, confirm/cancel 44px. Gaps: see edge cases 2 and 3 |
| Callers of stats, `upcomingAppointments`, FunnelMap/FunnelDrawer props | ✅ | Pass | Stats response is additive; `upcomingAppointments` has a new optional last argument (callers at route :814 and the test pass 3 arguments); `GhostProjection` and all types still exported from `insight/index.ts`; new props optional |
| "Once handled, the card stops asking" | ✅ | **Fail** | Bug 1 |

### Issues Found

#### Bugs (must fix before commit)
1. **The card keeps raising people the button can never write to.** File: `components/business-os/insight/LiveDashboard.tsx:3036-3037` (also `:3115`). Severity: Medium
   - The chip, the "needs you" flag, the pill and `markerIssue` count someone as handled only by `sent`, which means "since this stage". The button follows the ever flags.
   - Steps: a lead got the reminder while in פנייה and was then moved to ייעוץ ראשוני. Or the chaser is on and invited them in פנייה.
   - Expected: they stop counting as "needs you", like anyone else who has been handled.
   - Actual: the stage stays flagged and in the pill for good. The button has nobody to send to, so the card only offers "open contacts". This is what SA comment 1 described, left over in the issue count. It is likely common on accounts where the chaser is on.
   - Fix: count someone as handled when `sent || reminded_ever || (leadChaserOn && invited_ever)`, in `handledOver14`, `oldestUnhandled` and `markerIssue`.

#### Performance Issues (should fix)
- None new. SA's optional item still stands: `dayKeyInZone` builds a new `Intl.DateTimeFormat` on every call (twice per contact).

#### Edge Cases (nice to fix)
1. `LiveDashboard.tsx:2841`: the comment says the no-stages fallback "keeps the map, gaps and drawer above exactly as they were". That is not true since D8.
2. `FunnelDrawer.tsx:364`: `sm:min-h-0` takes away the 44px height from 640px up, but the phone stack runs to 700px. So between 640px and 700px the name buttons are about 30px tall. Use a 700px breakpoint, or keep 44px.
3. `app/business-os/crm/page.tsx:929`: the "הצגת כולם" text button is under 44px on phones. The banner shows the raw stored `stage_label`, while the dashboard shows `localizeStageLabel`, so the two can name the stage differently.
4. When every recipient is getting a reminder, the button still says "שליחת קישור לקביעת פגישה". The preview does explain it.
5. `not_found`, `owner_only`, `relationship_ended` and `send_failed` show the generic "לא נשלח". This is acceptable.

### Existing tests (judged by reading, not run)

| Test | Verdict | Key assertion |
|---|---|---|
| `journeyCohort.test.ts` (new) | Pass | Mockup: `becameClients 3`, `stillWaiting 6`, `tooNew 1`, `arrived - tooNew = 9`, `directToClient 3`. Marker buckets `[0, 1, 5]`. Jerusalem `daysInStage(...) = 1` vs floor `0`. `'Not/AZone'` reads UTC (3). There are 25 generated mixes, and in each one the parts sum to `arrived` |
| `stageFlow.test.ts`, `funnelGap.test.ts`, `pickLeak.test.ts` | Pass | Functions untouched (stageFlow diff is additions only) |
| `appointmentFacts.test.ts` | Pass | `upcomingAppointments(client, 'u1', '2020-01-01')` → 1; `untilIso` undefined behaves as before |
| `theFunnelDrawerReadsInBothThemes` | Pass | No `background: '#…'` literal (wait fills come from `WAIT_FILL`); new inks `#fff`, `#F5A35C` are light (>140) |
| `everyPressableWearsOneColour` | Pass | FunnelDrawer and LiveDashboard still contain `--v2-primary` and `ap-primary-lift`; no `boxShadow: '0 2px 8px -2px`, no `linear-gradient(135deg, #F97316` |
| `funnelSaysWhyItIsQuiet` | Pass | `const funnelGaps` … `const tips` block unchanged. The `/** Says which period` anchor was already missing before this change, so `tipsBlock` runs to the end of the file. It still contains no `resolvedInsights` |
| `offSiteDemandIsItsOwnNumber` | Pass (Part 1 anchors) | `sub:\n offSite > 0`, `{station.sub && (` in FunnelMap, `}, [funnelNodes, hasPublished, stats.offSiteActions, t]);` all present. The channel-tile assertions belong to the channels work |
| `ownerPressAndDeferral5b` | Pass | Send route still has `sender: 'owner'` and `jobForNeedsYouAction('send_booking_link')` |
| Stats guards (`aPackagePurchase…`, `bookedThisWeek`, `everyBookingsService…`, `lateMoney…`), `rangeCap.source.guard` | Pass | Their anchors are untouched. The new constant `JOURNEY_PEOPLE_CAP = 50` and `answerActivitiesFor` (`limit(1000)`) are under the caps |
| Other LiveDashboard guards (`quietAroundTheIdleCard`, `theAdvisorHasOneMark`, `dashboardTopRowStacksOnAPhone`, `oneAgentAnswersEveryCard`, `theCardSaysWhoIsChasing`, `surfacesAgree`) | Pass | None of their anchors is in the diff |

### Manual click-through for the user (localhost, read-only presses only)

Desktop at 1280px, then phone at 390px (devtools). Hebrew, dark and light.
1. Dashboard: the title "המסע של הלקוחות שלך" and the pill. Stage cards each show a number, its window ("כרגע" / "30 הימים האחרונים") and a chip. Check: פנייה 7, ייעוץ ראשוני 1 with "מחכה כבר 95 ימים", לקוח 4 with a meetings chip, הושלם 0 with "עוד אין".
2. No detail card is open on load.
3. Press פנייה: the card opens. The bar reads 1/1/5 and 7 names are listed. Press פנייה again: it closes. Press ייעוץ ראשוני: it switches.
4. Press "6 עוד לא קבעו פגישה": the bar reads 0/1/5, 6 names are listed, and the 6-day contact is not among them.
5. Two-month bar: 9 counted, 3 clients and 6 who have not booked, plus the "not counted yet" note.
6. Press a name: the contact opens in CRM (read only; close it).
7. Press הושלם (empty): an empty-state card opens. Press "פתיחת אנשי הקשר" on לקוח: CRM opens with only that stage. Press "הצגת כולם": the address loses `?stage=`.
8. Press the send button on a card **only to view the preview**: the email, the recipients and the consequence line. Then press **ביטול**. **Do NOT press שליחה except on a test account with test addresses.**
9. Phone width: the cards stack with down arrows, the marker is full-width, and every press target is easy to hit.
10. Switch to English and Spanish: no raw `jcard.` keys anywhere.

### Re-verification after Dev fixes (QA, 2026-12-13, read only)

| Item | Result | Evidence |
|---|---|---|
| Bug 1 (issue count ignored the ever flags) | ✅ Fixed | `isHandled = sent \|\| reminded_ever \|\| (leadChaserOn && invited_ever)` (`LiveDashboard.tsx:2941`). It now drives `handledOver14`, `oldestUnhandled` (`:3049-3051`) and `markerIssue` (`:3126`), and so the flag, chip, tone and pill. It is the exact complement of `recipientsOf`'s exclusions, so nobody is flagged whom the button cannot reach |
| Edge 1 (stale comment) | ✅ Fixed | `:2841-2843` now states D8 |
| Edge 2 (44px to 700px, FunnelDrawer) | ✅ Fixed | `min-h-[44px] min-[701px]:min-h-0` (`FunnelDrawer.tsx:365`), which matches the 700px phone breakpoint |
| Edge 3 (crm "show all" size, label) | ✅ Fixed | `min-h-[44px] min-[701px]:min-h-0` (`crm/page.tsx:937`); the banner uses `localizeStageLabel(stageFilter, stored, language)`, the same call the dashboard makes |
| Edge 4 (reminder wording) | ✅ Fixed | `sendLabel` picks `jcard.action.reminder` when every recipient is a reminder, for both stage and marker buttons |
| he/en/es | ✅ | 127 added keys in each, same set (`jcard.action.reminder.one/.other` added to all three); no key used by the code is missing; 0 em dashes |
| Existing tests | ✅ Still satisfied by reading | Anchors for `offSiteDemandIsItsOwnNumber` and `funnelSaysWhyItIsQuiet` are present; no `resolvedInsights` after `const tips`. There are no hex `background:` literals, orange gradients or `boxShadow: '0 2px 8px -2px` in FunnelDrawer or LiveDashboard. The send route, stats route and `stageFlow` are not changed by the fix |

Edge 5 (generic "לא נשלח" for rare refusal reasons) stays as accepted.

### Final Status
- [x] All acceptance criteria pass — ready for commit (judged by reading; the build and tests still to be run when the user asks)
- [ ] Issues found — Dev must address before commit

## Commit Info

[RM will populate this section]

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | Plan with open decisions |
| 2026-12-13 | Implemented | Rescoped to a redesign of existing components (no new routes or repositories); defaults D1 to D7 applied; Part 2 (channels) moved to another developer |
| 2026-12-13 | SA fixes | Ever-sent flags drive the button; parallel reads; preview focus; 44px names on phones; `?stage=` cleared; comment updated; D8 recorded (user: new look for all) |
| 2026-12-13 | QA fixes | Handled matches the button; reminder wording; 44px to 700px; shared stage label on the CRM filter |
| 2026-12-13 | QA (read-only) | One Medium bug (the issue count ignores the ever flags), five edge cases, existing tests judged passing by reading |
| 2026-12-13 | QA re-verification | Bug 1 and edge cases 1 to 4 fixed and checked by reading; PASS |
