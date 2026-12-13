# Workplan: Money card, Option B (the story as a timeline)

> **Last Updated**: 2026-12-11

**Developer:** Dev
**Branch:** `fix/chat-coverage-batch` (main workspace, as instructed; RM owns branching)
**Requirement:** owner-approved mockup (artboards OptionB, OptionBPerMeeting), spec relayed by TL in the task brief
**Date:** 2026-12-11
**Status:** Code Complete

## Overview

The expanded order card on the Money page becomes a story: who and what, three figures, a timeline of what happened and what comes next, one "next step" line with one button, and a compact footer. The collapsed row is unchanged. Orders the timeline cannot describe keep today's expanded body (fallback, never blank). Two wording bugs are fixed on the way.

## Analysis Summary

| Area | Touches |
|---|---|
| Page | `components/business-os/money/MoneyFlowPage.tsx` (`OrderCard` expanded body only) |
| Drawer helper | `components/business-os/money/MoneyOrderDrawer.tsx` (`scheduleOf` date wording only; no actions moved) |
| Pure logic | new `lib/payments/moneyStory.ts` (steps, figures, next step, footer from a `MoneyItem`) |
| Data | `app/api/payments/money/route.ts`: installment `meeting_id`, the meetings it names, the business's reminder settings and whether the collection agent is live |
| Repositories | `SchedulingBookingRepository.findMeetingsByIds`, `BusinessProfileRepository.getReminderSchedule` (both `user_id` scoped) |
| Copy | `lib/business-os/translations/{en,he,es}.ts`, `money.story.*` |

Tables / columns read (verified against migrations): `payment_plan_installments.meeting_id` (20261074), `scheduling_meetings.id, start_time, meeting_status ('held' / 'no_show' / 'cancelled' / NULL), session_number` (20261073), `business_profiles.payment_reminder_days_before, payment_overdue_reminder_days, chase_invoices_enabled` (20261157 and the chase-switch migration).

## Implementation Approach

1. **One pure builder** (`buildMoneyStory(item, ctx)`) returns structured phrases (translation key + English fallback + already-formatted params), so it is testable without React and the card only renders. Returns `null` for anything it cannot describe (draft only, several unrelated invoices with no plan), and the card then draws the old body.
2. **Figures per currency** from `itemFlow` over a per-currency slice of the item, never summed across currencies. Second figure: OWED (red when any is late) / TO COME (date plan, nothing late) / BILLED (per-meeting plan, nothing awaiting) / REFUNDED (fully refunded order). Third: ORDER, or AGREED for a per-meeting plan.
3. **Steps from real data only.** Reminder and agent steps appear only when the route returned the business's settings; the agent date reuses `agentStatementStartsAfter` (the same rule the `invoice_unpaid` card uses) and is shown only when `chase_invoices_enabled` is on and `agentCoverage(...).has('invoice_unpaid')` (the agent window exists only with the chaser on, per `invoiceChaseOrder`). "Quote accepted" is not shown: no column links a booking to its quote on this read, so "Booked" is used rather than an invented step.
4. **Next step**: one tinted line, first sentence bold, one button. "Open the order" opens the existing `MoneyOrderDrawer`; for a meeting that needs an answer the button is "Open the booking" (CRM booking) and "Open the order" becomes a link. No drawer action is duplicated.
5. **Wording bugs**: the card's not-yet-due part now says "Not yet due" (`payments.not_yet_due`) instead of `payments.awaiting_collection`, whose copy ("late included") belongs to the strip's full-outstanding figure. A per-meeting period with no due date says "after meeting N" (or "when the work is done" with no meeting) instead of "Due · —", in both the card's fallback list and the drawer.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/payments/moneyStory.ts` | create | the pure step builder |
| `lib/payments/__tests__/moneyStory.test.ts` | create | focused tests |
| `lib/payments/moneyItems.ts` | modify | optional `MoneyPeriod.meeting` |
| `lib/repositories/SchedulingRepository.ts` | modify | `findMeetingsByIds` |
| `lib/repositories/BusinessProfileRepository.ts` | modify | `getReminderSchedule` |
| `lib/repositories/ProposalRepository.ts` | modify | `findAcceptedQuoteDates` |
| `components/business-os/money/MoneyOrderStory.tsx` | create | the card's drawing |
| `app/api/payments/money/route.ts` | modify | meeting join, reminder settings, `reminders` in the response |
| `components/business-os/money/MoneyFlowPage.tsx` | modify | timeline card, fallback, label fix |
| `components/business-os/money/MoneyOrderDrawer.tsx` | modify | "after meeting N" date wording |
| `lib/business-os/translations/{en,he,es}.ts` | modify | new strings |

## Task List

- ✅ Step 1: workplan
- ✅ Step 2: repository reads (meetings by id, reminder schedule)
- ✅ Step 3: route: `meeting_id`, meetings, reminders + agent; orphan grouping and origin label untouched
- ✅ Step 4: `moneyStory.ts`
- ✅ Step 5: card UI (mockup values), fallback to the old body
- ✅ Step 6: wording fixes ("Not yet due", "after meeting N")
- ✅ Step 7: translations en/he/es
- ✅ Step 8: focused tests (not run, per instruction)

## Known Limits and Open Questions

| # | Item |
|---|---|
| L1 | Resolved: one owner-scoped read (`ProposalRepository.findAcceptedQuoteDates`, accepted or stopped quotes, either booking column) sets `item.quote`, and the timeline starts at "Quote accepted". |
| L2 | The reminder step is the business's schedule (stored days), not the `payment_reminders` rows actually sent, so it says "next on" / "last one", never "sent". |
| L3 | Resolved (owner: nothing breaks): "Open the order" keeps its old handler, the booking in the CRM, shown only with a booking and a client. "Open the booking" (needs-an-answer case) uses the same handler. "See the whole story" opens the drawer. |
| L7 | One colour language: the collapsed row's bar and dot now read `storyTone` / `STORY_COLOURS` (green paid, grey not yet due, red late, amber needs an answer, neutral grey refunded/cancelled). The summary strip and chips keep the page's `TONE` (`moneyStatusTone`), unchanged. The expanded fallback list (`scheduleTone`) is also unchanged. |
| L4 | Mockup hexes are used for dots, bars, figures and buttons; surfaces, borders and muted text use V2 tokens. The tinted boxes are translucent so they read on the light theme too, but the red/green figure text was tuned for dark. |
| L5 | Corrected (SA 8). Full page load: reminder settings (1) and agent coverage (2), started before the installment read; quotes (1 per 100 head bookings, normally 1) started in parallel; meetings (1, plus 1 when a meeting was moved) only when a plan names meetings. One contact (`contact_id`, the CRM drawer): the meetings read only. |
| L8 | Known, not fixed (SA 6): `todayKey()`, and so `itemFlow` lateness page-wide, uses the device's day. The story uses the business zone only for a meeting's instant. |
| L6 | Tests written, not run (instruction). |

## Existing Tests Touched

None. New: `lib/payments/__tests__/moneyStory.test.ts`, `components/business-os/money/__tests__/theCardTellsTheStory.guard.test.ts`, `lib/repositories/__tests__/moneyTimelineReads.test.ts`. The guards in `components/business-os/money/__tests__` and `lib/payments/__tests__` that read `MoneyFlowPage`, `MoneyOrderDrawer` and the money route were checked against the new source by reading them (state chain, `opacity:` dimming, `money.entries_title` list, `notInBooking` line, `lendPlanChargesTheirBooking` within 1200 chars of `buildMoneyItems(`, subscription select).

## SA Review Notes

## SA Fixes (Dev, 2026-12-11)

| # | Fix |
|---|---|
| 1 | Refunds are worked out per currency (`currencySlices` / `refundedText`) and listed side by side ("USD 50.00 · ILS 20.00"), never summed. |
| 2 | Text and outline colours have a light and a dark value (`--money-story-paid-ink`, `--money-story-late-ink`, `--money-story-hollow` in `app/globals.css`); fills keep the mockup values. "See the whole story" and the client link get a 44px target. |
| 3 | Late next step reads who chases TODAY: chaser (next reminder date), agent (chasing), before the agent starts (its date), past the agent's stop day ("has stopped"), switch off ("nothing is chasing"), past the last reminder with no agent ("nobody is chasing this any more"). The last three ask the owner to send a reminder from the drawer. Attention stays on. |
| 4 | The route sends `windows: invoiceChaseOrder({ milestones, chaserOn, agentThroughDay: coverage.get('invoice_unpaid') ?? null })`; the story reads it with `windowForDay`, moved unchanged to the pure `jobs/senderWindow.ts` (re-exported by `senderOrder`). |
| 5 | `findMeetingsByIds` answers a `moved` meeting with the newest attempt of the same session (same booking and session number, highest occurrence), keeping the requested id. The story never says "not marked yet" for a non-null status, and an unresolved `moved` meeting is undated. |
| 6 | A meeting's "in N days" uses its day in the business timezone (`timeZone` in `StoryContext`, from `LanguageContext`). |
| 7 | `buildMoneyStory` and `storyTone` are wrapped per row; a throw draws the old body / old dot. |
| 8 | Reminder, coverage and quote reads skipped for `contact_id`; quote read starts in parallel over head bookings. L5 corrected. |
| 9 | "Send a reminder from "See the whole story"." in en/he/es. |
| 10 | Hebrew: "נשלחת לכתובת שבכרטיס" and "{amount} הוחזרו". |
| 11 | Tests: route degrade (`app/api/payments/money/__tests__/aFailedTimelineReadKeepsTheList.test.ts`), two-currency refund, moved meeting (story and repository), past last reminder, past agent stop day, business-zone day. |
| opt | A billed plan payment says "sent" only when the invoice was sent, else "raised". |

## Revised Layout (owner, 2026-12-11)

| Area | Change |
|---|---|
| Closed row | `rowSummary` (moneyStory.ts): the drawer's bar and words, "● Collected $30.00 ● Outstanding $30.00 · 1/2 paid · next due Dec 16"; "Not billed yet" (grey) for a per-meeting payment nobody has been asked for. Old bar and line kept as the fallback if it throws. |
| Palette | `STORY_COLOURS` / `PART_COLOURS` are the drawer's `STATUS_TONE` (+ the drawer's grey for not billed, amber only for "needs an answer"). This replaces the earlier grey "not yet due". |
| Open card | Four bands: header with one figures box (Collected / Outstanding, Overdue or Not billed yet / Order value or Agreed), status band (badge + facts + muted advice), STEPS (title, coloured status line, detail), buttons row (real buttons). No bar, no footer line, no next-step box. |
| Theme | New `--money-story-*` light/dark values in `app/globals.css` for inks, pills, bands, lines and the shaded cell. |
| Not matched | Hexes: the drawer's real colours are #22C58B / #F79009 / #F04438, not the #34d3a6 / #f5a623 / #ef5350 relayed; the drawer's were used so all three agree. The drawer itself still shows a not-billed payment as orange "Outstanding" (drawer not changed). The OVERDUE cell shows the late part only; a not-yet-due remainder shows in the steps and the closed row. |

## Refunded and Cancelled (owner, 2026-12-11)

| Area | Change |
|---|---|
| Kinds | `partly_refunded` added; a stopped plan or a voided bill (`flow.cancelled > 0`, nothing owed) is `cancelled`. |
| Closed row | Refund: "● Refunded $50.00 · paid and returned in full, Nov 25", right side "KEPT · OF $50.00". Stopped plan: "● Collected $15.00 ● Cancelled $15.00 · plan stopped", right side "FINAL · WAS $30.00". Per currency. |
| Open card | PAID / REFUNDED (−) / YOU KEPT, or COLLECTED / CANCELLED (struck, muted) / FINAL VALUE. Neutral badges: Refunded in full, Partly refunded, Plan stopped, Cancelled. Steps per the owner's list; a never-charged payment is struck with a dashed hollow dot. |
| Colours | Refunded and cancelled use the current palette (`STATUS_TONE`). "Not billed yet" now uses the drawer's Outstanding colour. |
| Not matched | No stop date: nothing on this read records when a plan was stopped (the subscription select is pinned by a guard test), so "plan stopped" and the "Plan stopped" step carry no date, and the band has no "Stopped on" sentence. |

## SA Code Review

**Code Review by SA — 2026-12-11**
**Status:** 🔄 Fix Required (CHANGES REQUIRED; bounded fix list, no redesign)

Reviewed by reading only (no tsc, build or jest, per instruction).

### What holds

| Check | Result |
|---|---|
| Phantom columns | ✅ Every new column exists in migrations: `payment_plan_installments.meeting_id` (20261074), `scheduling_meetings.start_time / meeting_status / session_number` (20261073, 20261086), `business_profiles.payment_reminder_days_before / payment_overdue_reminder_days / chase_invoices_enabled` (20260723, 20260918, 20261157), `proposals.decided_at / package_booking_id`, status `stopped` (20260913, 20261002, 20260928b). `meeting_id` on installments is already selected by `packageSessionLines.ts`, so it is live. |
| Scoping and repositories | ✅ All three new reads go through repositories, `.eq('user_id', userId)`, chunked (200 / 100). |
| Degrade, never break | ✅ Each new read catches and returns an error or null; the route only warns. `agentCoverage` fails open. A failed read loses a step, not the route or the old card. |
| Fallback | ✅ `story === null` draws the old body unchanged (plus `undatedWhen`). |
| No drawer action on the card | ✅ Only "Open the order"/"Open the booking" (same `onOpenBooking`, same `bookingId && contactId` condition as before), "See the whole story" (drawer) and the client link. Same three destinations as the old body. |
| Existing behaviour | ✅ Selection, collapse, filters, search, totals strip, drawer, refund note, plan cancel, orphan grouping (`lendPlanChargesTheirBooking`) and the "not part of a booking" line all untouched or carried into the story header. Only one `<Section>` / `<OrderCard>` call site. |
| One colour language | ✅ Row bar and dot read `storyTone` / `BAR_COLOURS` / `TONE_DOT`; story steps and next-box tints use `STORY_COLOURS`. `storyTone` and `nextStep` decide late / answer from the same predicates. Strip and chips keep `TONE`. |
| i18n | ✅ All 93 `STORY_COPY` keys plus 14 UI keys present in en, he, es (107 each); `payments.not_yet_due` exists in all three; no em dash. |
| Logging | ✅ No `console.*` in any touched file. Client bundle: `moneyStory.ts` imports nothing server-only. |

### Code Review Comments

1. `lib/payments/moneyStory.ts:737`, `:740`, `:767` — `itemFlow(item).refunded` is the WHOLE order and is printed with `item.currency`. On a two-currency order this sums money across currencies, which breaks a non-negotiable rule (CLAUDE.md § Currency). — Priority: **High**. Fix: take the refunded amount per currency (the same per-currency slice `figuresOf` builds) and print one phrase per currency, or leave the amount out when there is more than one currency. Add a two-currency refunded case to `moneyStory.test.ts`.

2. `components/business-os/money/MoneyOrderStory.tsx:41-50`, `:138`, `:143`, `:253`, `:338`, `:275` — light is the DEFAULT theme (`:root` in `lib/design-system-v2/v2-theme-tokens.css`). On white, `#34d3a6` text (Paid figure, "See the whole story") is about 1.9:1, `#ff8a80` (owed figure, late step detail) about 2.3:1, and the hollow dot border `#9aa4b5` about 2.5:1. Text needs 4.5:1, the dot 3:1. The workplan's L4 admits the text was "tuned for dark". — Priority: **High**. Fix: give those text colours a light and a dark value (CSS variables in the theme tokens, or `dark:` classes), e.g. a green around `#047857` and a red around `#b91c1c` on light. Keep the fills (dots, bars, button backgrounds) as they are.

3. `lib/payments/moneyStory.ts:792-803` and `:795-797` — the late next step says "Nothing to do unless {name} paid another way" whenever the chaser is on, even past the last overdue reminder with no agent. The `invoice_unpaid` card says the opposite there (nobody is chasing it, the owner must). Likewise, past the agent's stop day it still says "The collection agent is chasing it", while the card says the agent stopped. — Priority: **High** (the card and Needs You disagree on whether the owner has to act). Fix: when no future reminder exists and no agent window covers today, use `next_no_chase` + the reminder pointer and `attention: true`; when past the agent's last day, say so.

4. `app/api/payments/money/route.ts:540` — `agentOn = chaseOn && coverage.has('invoice_unpaid')` ignores the agent's stop day (`coverage.get('invoice_unpaid')`) and the "no window when start >= stop" rule (W-Q8). So the agent rule is not identical to the `invoice_unpaid` card, which uses `coveredByAgent(coverage, 'invoice_unpaid', overdueDays)`. — Priority: **Medium**. Fix: send `agentThroughDay: coverage.get('invoice_unpaid') ?? null` in `StoryReminders` and work out the window with `invoiceChaseOrder({ milestones, chaserOn, agentThroughDay })` + `windowForDay` (`lib/business-os/jobs/senderOrder.ts`), which item 3 then reads. Then the card, the sender and the story all use one definition.

5. `lib/payments/moneyStory.ts:658-685`, `:869-883` — a moved meeting is not handled. The move RPC (20261112) stamps the old attempt `meeting_status = 'moved'` and inserts a new row; it does not re-point `payment_plan_installments.meeting_id`. A per-meeting plan whose meeting was moved therefore shows the OLD date, "passed, not marked yet" in an `upcoming` dot (the words and the state disagree), and "Next meeting is on {old date}". — Priority: **High** for per-meeting plans. Fix: in the route, for meetings with status `moved`, resolve the current attempt (same `booking_id` + `session_number`, highest `occurrence_number`, owner-scoped, in the same repository method). In the story, never say `meeting_unmarked` for a non-null status; treat an unresolved `moved` as undated.

6. `lib/payments/moneyStory.ts:670` (`inDays(today, dayOf(meeting.startTime))`) — `dayOf` slices the UTC date of an instant. A meeting at 01:00 in Israel reads as the previous day, so "in N days" can be off by one against the date printed beside it (that one is formatted in the business zone). — Priority: **Medium**. Fix: turn the instant into a business-zone date key (`businessDayFor(new Date(startTime), zone).date`), with the zone passed in `StoryContext`. Known limit to record, not fix here: `todayKey()` (and so `itemFlow` lateness, page-wide and pre-existing) uses the device's day. Do not fix the story alone, or the card will disagree with the bar.

7. `components/business-os/money/MoneyFlowPage.tsx:1942` — `buildMoneyStory` runs during render with no guard. Any throw (e.g. `shiftBusinessDateKey` raises a `RangeError` on a malformed date key, or the non-null `!` at `moneyStory.ts:1029`) takes down the whole Money page instead of falling back. — Priority: **Medium** (owner's "nothing else breaks"). Fix: wrap the call in try/catch → `null`, so a bad row draws the old body.

8. `app/api/payments/money/route.ts:528-546`, `:744` — the CRM contact drawer (`fetchContactMoney`, `contact_id=`) never reads `reminders` or `item.quote`, yet pays for them. That is 1 profile read + 2 coverage reads + 1 or more quote reads, and the quote read is a sequential await after grouping. Total new queries per load is 5+, not the "up to three" in L5. — Priority: **Medium**. Fix: skip the reminder/coverage/quote reads when `contact_id` is set (keep the meetings read, since `scheduleOf` in the contact record uses `period.meeting`). Start the quote read in parallel with the post-grouping work, or with `remindersRead`. Correct L5.

9. `lib/payments/moneyStory.ts:215`, `:793` — "Open the order to send a reminder." points at a button that opens the CRM booking (L3), not the drawer where the reminder is sent. With no booking or no contact there is no button at all. — Priority: **Medium**. Fix: point the copy at "See the whole story" (the drawer) in en/he/es.

10. `lib/business-os/translations/he.ts:7080`, `:7096` — "ללקוח" is the masculine form. The owner asked for gender-neutral Hebrew. — Priority: **Low**. Fix: rephrase without the gendered noun, e.g. "נשלחת לכתובת שבכרטיס" / "{amount} הוחזרו".

11. Tests — no test covers the route's degrade (a repository returning an error or throwing leaves `items` intact and `reminders: null`), and none covers a two-currency refund or a `moved` meeting. — Priority: **Low**. Fix: add those three cases. QA should also check the CRM drawer's money view by hand.

### Optimisation Suggestions
- `MoneyOrderStory.tsx:249-256`: "See the whole story" lost its padded chip and is now 13px bare text, a small touch target. Give it the 44px minimum like the main button.
- `BAR_COLOURS.waiting` (`#3a465b`) sits on `--v2-border` `#475569` in dark: the not-yet-due segment nearly disappears there. Consider a lighter slate on dark.
- `datePlanSteps` (`moneyStory.ts:610`) labels a billed period `inv_sent` even when the invoice was only raised. Use `sentAt` to choose between `inv_sent` and `inv_raised`, as `invoiceSteps` does.

### Code Approved for QA: No
Fix items 1-9, then re-submit for a short SA pass (items 10-11 can ride along).

---

**SA Re-check — 2026-12-11** (read only; no runs)
**Status:** 🔄 Fix Required: ONE item left (R1). Everything else ✅.

| # | Result |
|---|---|
| 1 | ✅ `currencySlices` / `refundedText`: refunds listed per currency, never added. `figuresOf` uses the same slices. |
| 2 | ✅ Colour choice: light ink `#047857` / `#b91c1c` / `#64748b` passes on white, dark keeps the mockup values, fills unchanged, 44px targets added. ❌ Where the variables live: see R1. |
| 3 | ✅ Late next step: chaser (next date) / agent chasing / agent starts on X / agent stopped / switch off / nobody left. The last three point at the drawer. Timeline agent step also says "stopped". |
| 4 | ✅ `windowForDay` and `SenderWindow` in `jobs/senderWindow.ts` are byte-identical to the removed code (same bounds, same `Number.isFinite` guard, same first-match order). `senderOrder.ts` re-exports both, so existing importers are unchanged. `SenderId` is no longer used in `senderOrder.ts` (import correctly dropped). `senderWindow.ts` takes a type-only import from `./jobs`, so nothing reaches the browser bundle. The route builds windows with `invoiceChaseOrder({ milestones, chaserOn, agentThroughDay: coverage.get('invoice_unpaid') ?? null })`: same definition as the sender and the card, W-Q8 included. |
| 5 | ✅ `findMeetingsByIds`: second read only for bookings holding a `moved` row, `.eq('user_id')` + `.in('booking_id')`, chunked, no `.or()`. `occurrence_number` exists (20261073, NOT NULL DEFAULT 1). Matches on same booking + same `session_number` (null matches null, which is right for an ordinary booking), highest occurrence wins, requested id kept. The story never says "not marked yet" for a non-null status, and an unresolved `moved` reads "moved, new time not known", undated. |
| 6 | ✅ `dayInZone` uses `businessDayFor` with `timezone` from `LanguageContext`: the same zone `formatDate` uses. |
| 7 | ✅ `buildMoneyStory` and `storyTone` are each in try/catch per row; a failure falls back to the old body / old dot. |
| 8 | ✅ For `contact_id`, the reminder, coverage and quote reads are skipped; the meetings read is kept. The quote read starts early over head bookings and is awaited after grouping. A failed read only warns. |
| 9 | ✅ "Send a reminder from "See the whole story"" in en/he/es; quoted labels match `money.open_detail` in each language. |
| 10 | ✅ Hebrew rephrased without "ללקוח". All 113 `money.story.*` keys present in en/he/es, no em dash. |
| 11 | ✅ Route degrade, two-currency refund, moved meeting, past last reminder, past agent stop day and business-zone day are all covered (not run). |

**R1 — `lib/design-system-v2/v2-theme-tokens.css:85-91, 131-135` — Priority: High (breaks an existing guard).**
`lib/design-system-v2/__tests__/themeStylesheetMatchesProvider.guard.test.tsx` test (3) requires every declaration in this file to match `/^--v2-[a-z0-9-]+$/`. The file header says the same ("Custom properties only", exactly what the provider writes). `--money-story-*` fails that test. Renaming to `--v2-*` does not help either: test (3a) then fails, because the sheet must equal the provider's 45 tokens. No other component reads these names, so nothing renders differently, but the gate goes red.
Fix (either one, nothing else changes):
- (a) Remove the six lines from `v2-theme-tokens.css` and declare the same three variables in `app/globals.css` under `:root` and `.dark`. That file only forbids `--v2-*` names (test 4c).
- (b) Drop the variables and use Tailwind's class-based dark variant on the few elements (`text-[#047857] dark:text-[#34d3a6]`, etc.). `@custom-variant dark` is bound to `.dark` in `app/globals.css`.

Keep the `var(..., light)` fallbacks in `MoneyOrderStory.tsx` either way.

### Code Approved for QA: Yes, on condition R1 is fixed
R1 is mechanical. Once the variables leave `v2-theme-tokens.css`, the code goes to QA without another SA pass. QA should also check the CRM contact drawer's money view and a per-meeting plan with a moved meeting, in the light theme.

---

**SA Re-review of the revised layout — 2026-12-11** (read only; no runs)
**Status:** 🔄 Fix Required: two items (V1, V2), plus two Low.

Scope: `lib/payments/moneyStory.ts` (rewritten), `components/business-os/money/MoneyOrderStory.tsx` (rewritten), `MoneyFlowPage.tsx` (closed row via `rowSummary`, open card), `app/globals.css` (`--money-story-*`), translations.

| Check | Result |
|---|---|
| Earlier SA fixes still in place | ✅ Per-currency (`currencySlices`, `refundedText`, `moneyList` groups by currency, row `words` and `headline` per currency, bar on the row's own currency). `windowForDay` over `invoiceChaseOrder` windows, agent stop day included. Moved meeting undated and never "passed". `dayInZone` for "in N days". The route is unchanged since the last pass (contact-path skips, scoped repositories, no new selects). |
| Fallback on throw | ✅ `buildMoneyStory` → old body; `rowSummary` → old bar and line (`state.text`). Both are wrapped per row. The `!` on the invoice entry was replaced by `if (!entry) return null`. |
| No duplicated drawer action | ✅ Buttons are See the whole story (drawer), Open the order / Open the booking (the same `onOpenBooking`, never both, same `bookingId && contactId` condition), and The client's card. Nothing that sends, voids, refunds or cancels. |
| Real buttons | ✅ `<button type="button">` with 44px height (see L1 for the client card). |
| Light theme | ✅ Text and outlines read `--money-story-*`, declared in `app/globals.css` `:root` / `.dark`. That file only forbids `--v2-*` declarations, and `var(--v2-border)` is a use, so the R1 guard holds (QA ran it green). Light inks: `#047857`, `#b91c1c`, `#b45309`, `#92400e`, `#64748b`, pills `#065f46`/`#d1fae5` etc., all ≥ 4.5:1 for text and ≥ 3:1 for outlines. `STATUS_TONE` hexes are used only for dots and bar fills, never text. |
| Colour not the only signal | ✅ Every dot has a word (sr-only state, including `void`); a struck title is also labelled "Cancelled, not charged". |
| i18n | ✅ All 123 `STORY_COPY` names plus 26 UI keys are in en/he/es (144 `money.story.*` each), and the page's `payments.*` labels are present. No em dash. Hebrew stays neutral: "{name}: שולמו …" (passive voice), "אצלך" (same spelling for either gender), and `the_client` is "בהזמנה הזאת". |
| Phantom columns | ✅ No new select in this round. |
| Business timezone | ✅ As before. Known limit unchanged: `todayKey()` uses the device's day, page-wide. |

**V1 — `lib/payments/moneyStory.ts:475` (`classify`) and `:659-661` (`isStoppedPlan`) — Priority: High (changes what existing PAID orders say).**
`flow.cancelled > 0` with nothing owed now makes the whole order `cancelled`. That check runs before `collected > 0`, which the previous code checked first. So a common case reads as a dead order: an invoice voided and reissued, then paid; or a plan with one milestone replaced, the rest paid. The closed row says "cancelled" or "plan stopped", the right side says "FINAL · WAS $200" (the voided bill counted in "was"), and the open card badges "Cancelled" / "Plan stopped". The comment kept at `MoneyFlowPage.tsx` ~1800 records the same mistake ("a single dead milestone spoke for the whole order", booking da424f7c). `isStoppedPlan` reads any cancelled period as a stopped plan, but `MoneyPlan.status` already carries `'cancelled'` (`moneyItems.ts:265-270`).
Fix: `cancelled` only when `item.bookingCancelled`, or `item.plan?.status === 'cancelled'`, or nothing was ever collected (`flow.collected + flow.refunded <= 0`). Otherwise keep `paid` / `partly_refunded`, and show the voided bill or period as the struck `void` step it already builds. `isStoppedPlan` should read `item.plan?.status === 'cancelled'`. Add tests: paid plus voided reissue → `paid`, and a paid plan with one cancelled milestone and `plan.status 'active' | 'completed'` → `paid`.

**V2 — `components/business-os/money/MoneyFlowPage.tsx:2118-2147` with `moneyStory.ts:686-700` — Priority: Medium (closed-row regression).**
The old closed line led with "Cancelled ·" for any `item.bookingCancelled` (`state.text`, the `off` branch). `rowSummary` only says so once nothing is owed. A cancelled booking with money still owed (a cancellation fee, or a bill not voided yet) now shows a normal "● Outstanding $X · due …" row with no sign the job is off.
Fix: when `item.bookingCancelled`, put "cancelled" first in `tail` (or ahead of the words) even while money is owed. The open card's status band should say the same.

**L1 — `MoneyOrderStory.tsx:313-325` — Low.** "The client's card" is now a `<button>` that sets `window.location.href`. It loses link behaviour (open in a new tab, middle-click, the screen reader's "link" role) that the old `<a href>` had. Fix: an `<a href>` styled like the other buttons. Same look, same place.

**L2 — `moneyStory.ts:679-684` — Low.** `paidOf` now also prints on single-bill rows ("· 1/1 paid", "· 0/1 paid"), where the old row showed it only for plans. That is extra text on most rows. Consider plans only, as before.

### Code Approved for QA: No, until V1 and V2 are fixed

**Dev fixes (2026-12-11):**
- V1: `classify` calls an order cancelled only when the booking is cancelled, `plan.status === 'cancelled'`, or nothing was ever collected; `isStoppedPlan` reads `plan.status`. A voided-then-reissued bill or a replaced milestone stays paid / partly refunded, the void a struck step. Tests added (reissued bill; plan `active` and `completed` with one cancelled milestone).
- V2: `rowSummary.lead` ("Cancelled", drawn first) and a first status-band sentence ("The booking was cancelled.") while a cancelled booking still owes money. Test added.
- L1: "The client's card" is an `<a href target="_blank">` styled like the buttons.
- L2: "n/m paid" on plans only.
Both fixes are small and local to `classify` / `isStoppedPlan` / `rowSummary`. Send back for a short SA look at those two functions and their new tests; L1 and L2 can go in the same pass. Then QA's browser check is still owed: light theme, a paid order with a voided reissue, a cancelled booking with money owed, the CRM drawer, and a moved meeting.

---

**SA check of V1, V2, L1, L2 — 2026-12-11** (read only; no runs)
**Status:** ✅ Code Approved for QA

| Item | Result |
|---|---|
| V1 | ✅ `classify` (`moneyStory.ts:471-491`): with nothing owed, an order is cancelled only when the booking is cancelled, `plan.status === 'cancelled'`, or nothing was ever collected. Otherwise partly refunded / paid / refunded. A paid order keeps its order value on the right (no "FINAL · WAS"), and its void is a struck step. `isStoppedPlan` (`:674-678`) reads `plan.status`. Tests at `moneyStory.test.ts:618` (reissued bill) and `:633` (`active` and `completed` plans with one cancelled milestone). |
| V2 | ✅ `rowSummary` returns `lead` "Cancelled" for a cancelled booking that still owes, drawn first at `MoneyFlowPage.tsx:2137`. The status band leads with "The booking was cancelled." (`statusOf`, `:1236-1241`). A fully cancelled order keeps its own tail and badge, with no doubled "Cancelled". Tests at `:659-671`. The new keys `r_cancelled_lead` and `f_booking_cancelled` are in en/he/es, with neutral Hebrew ("בוטל", "התור בוטל."). |
| L1 | ✅ A real `<a href>` with the button styling and a 44px height. Low note, not blocking: `target="_blank"` makes it open in a NEW tab, while the old link opened in the same tab. Drop `target`/`rel` if the owner wants exactly the old behaviour. |
| L2 | ✅ `paidOf` is plans-only again; tests at `:411`, `:419`, `:426`, `:553`. |

**Totals strip / Collected figure:** nothing in this work changes them. `MoneyFlowPage.tsx`'s diff only ADDS `setReminders(...)` after the existing `setTotals` / `setPeriodTotals` in `load()`. The strip's code (`shown = periodTotals ?? totals`, `collected = shown?.collected ?? 0`, `:625-676`) is untouched, as is the route's totals computation. The strip draws **0 whenever `totals` is null**, which is its starting state until the first response lands, and also what it keeps after a failed load (the `catch` / `!body.success` paths return before `setTotals`). So "Collected 0" beside "Loading…" is the first-load state, or a request that failed. A route 500 while the dev server recompiled mid-edit fits that. It is pre-existing and not caused by this work. If it shows up again after a full load, check the `/api/payments/money` response (`success`, `data.totals`) before suspecting the card. Separately, the same route file also carries `lendPlanChargesTheirBooking` from the plan-payment-keeps-its-booking work. That moves a plan charge under its order and does not change what is counted, but it is the one other change in that file.

### Code Approved for QA: Yes
QA's browser check is still owed: light theme, a paid order with a voided reissue, a cancelled booking with money owed, the CRM drawer, a moved meeting, and the strip after a full load.

## Cancelled + Refunded (owner, 2026-12-11, booking 5ec73001)

- Any refund uses PAID | REFUNDED | YOU KEPT, cancelled bookings included; the closed row's right side reads KEPT · OF the same way. COLLECTED | CANCELLED | FINAL VALUE only when nothing went back.
- Badge "Cancelled · refunded"; "The booking was cancelled by you / by the client." (from `scheduling_bookings.cancelled_by`, added to the route's existing bookings select; its guard pins only the prefix), then the refund sentence, then "Nothing is owed."
- Steps: Booked (meeting <date> from `start_time`) → Paid → Refunded (in full) → Booking cancelled (by you). The connector into a refund or cancellation is the refunded colour, the dot solid.
- Not matched: no cancel DATE. `scheduling_bookings` has no `cancelled_at` (only `cancelled_by` / `cancel_reason`), so "on Dec 4" is left out of the sentence and the step.

## Events in time order (owner, 2026-12-11, booking 46142cad)

- `closedSteps` builds one event per fact and sorts by timestamp: Booked (`created_at`, meeting as detail) → Payment n paid (`paid_at`) → Payment n refunded (`refunded_at` of its invoice or charge) → Booking cancelled / Plan stopped → Payment m not charged (`cancelled_at`, "was due <date>"). Over six steps, paid and refunded merge into one step.
- Added to the route's existing reads: `payment_plan_installments.cancelled_at`; the booking's `created_at` was already selected and is now carried.
- Fallback: the booking's cancellation has no timestamp (no `cancelled_at` on `scheduling_bookings`), so it sits after the last money event and before the uncharged payments. A voided invoice has no void time on this read, so it goes last.

## Every order uses the card (owner, 2026-12-11, booking 6caf0b33)

`classify()` no longer returns null for shapes it could not tell; the old body is now drawn only for an empty order (or a throw, still caught in `MoneyFlowPage`).

| Shape | Was | Now |
|---|---|---|
| Plan + a bill no instalment claims (`strayEntries`) | null | Plan kind kept. The bill is its own step, woven in by date without reordering the plan: "Separate invoice · ₪400", "Due Dec 19", "ZAQB5FXK-0021, not part of the plan". Counts in late/next-due; the band adds "Check ZAQB5FXK-0021 (₪400): it is a separate invoice, not part of the plan." and drops "Nothing to do now" when calm. |
| Several unpaid bills, no plan | null | New kind `bills`: each bill a step in date order; the oldest late one drives the badge ("INV-2 is 3 days late."), else the next due. |
| Owed money with no invoice | null | Same `bills` kind: a "Payment request · {amount}" step. Late: red, but no chaser claim (chasers chase invoices). |
| Drafts only (nothing collected, nothing cancelled) | null | New kind `draft`: "Not billed yet" badge, draft steps "Draft, not sent yet", figures COLLECTED · NOT BILLED YET (the drafts) · ORDER VALUE. Closed row: not-billed bar part and "not billed yet" tail. |
| Zero-amount paid entry / only binned drafts | null | `paid` / `cancelled`. |

- **Order value is the deal.** Coordinator correction: 6caf0b33 was sold for ₪800; the stray is most likely a duplicate bill for payment 2. `orderValueOf(item)` = `item.amount` less separate strays, used by the open card's ORDER VALUE cell and by the closed row's right side (`MoneyFlowPage`), so both read ₪800. The stray's owed money stays in the bar and in the owed figures, since the client was sent it.
- A stray the processor marked as a plan period (`isPlanPeriod` / `planPeriod`) is shown as "Payment n", never called separate, and not taken off the order value.
- A paid plan's paid or voided strays are now events in `closedSteps` as well.
- Still null: an order with no entries and no plan, and plan periods marked paid with no payment entry behind them (nothing true to say).
- Tests: `lib/payments/__tests__/moneyStory.test.ts` § "every order uses the card"; the old "returns null" case now asserts the new kinds. Not run (owner rule); QA to run.

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full + regression (owner's rule: nothing else breaks)
**Strategy used:** A (Jest unit / source guards) + B (route and repository tests with mocked Supabase). D (browser check) could not be done: no browser tool in this session.
**Focus:** all (api, ui source guards, schema of reads, i18n)
**Skipped:** build (not asked; `.next` untouched), browser check (no tool)
**Input source:** TL prompt

### Test Coverage

| Area | Tested? | Result | Notes |
|---|---|---|---|
| New tests: `moneyStory.test.ts`, `theCardTellsTheStory.guard`, `moneyTimelineReads`, `aFailedTimelineReadKeepsTheList` | ✅ | Pass | 4 suites, 47 tests |
| `lib/payments/__tests__` | ✅ | Pass | 78 suites, 1349 tests |
| `app/api/payments/money/__tests__` | ✅ | Pass | 3 suites, 19 tests (route degrade included) |
| `components/business-os/money/__tests__` | ✅ | Pass | 2 suites, 23 tests |
| `components/payments/__tests__` | ✅ | Pass | 20 suites, 249 tests |
| `lib/business-os/jobs/__tests__` (sender order, invoice reminders, agent) | ✅ | Pass | 23 suites, 413 tests. `windowForDay` / `SenderWindow` in `senderWindow.ts` compared by hand with the removed code: identical, re-exported from `senderOrder.ts` |
| `invoiceUnpaid*` gaps tests | ✅ | Pass | 2 suites, 11 tests |
| `lib/design-system-v2/__tests__` (incl. `themeStylesheetMatchesProvider` guard, R1) | ✅ | Pass | 7 suites, 660 tests. `--money-story-*` now lives in `app/globals.css` only |
| CRM contact drawer (`components/crm/contact-drawer/__tests__`) | ✅ | Pass | 54 suites, 839 tests |
| Repositories: Scheduling*, SchedulingBooking*, Proposal*, BusinessProfile*, `mutationOrSelect` guard, `moneyTimelineReads`, `planPaymentKeepsItsBooking.repos` | ✅ | Pass | 23 suites, 213 tests |
| `app/api/stripe/webhook/__tests__` | ✅ | Pass | 17 suites, 554 tests, 111 snapshots passed, none written |
| Earlier-today suites (all gaps suites, google-mail unit, isPackageBooking, aMakeUpDoesNotMakeAPackage, mirrorAfterMakeUp, aMakeUpBecomesTheBookingsMeeting, plan-payment-keeps-its-booking set, clientMessage set) | ✅ | Pass | 49 suites, 603 tests |
| Typecheck, touched/new files | ✅ | Pass | Full `tsc --noEmit`, 8 GB heap, finished normally (no OOM, 1717 diagnostics repo-wide). Filtered to the 58 touched/new .ts/.tsx files: 1 hit, `lib/payments/recordPlanPeriod.ts(257,7) TS2322` on `invoice_id: localInvoice?.id ?? null`, which is unchanged from main (line 235 there) and not part of this work. No error in any money-card file |
| `npm run lint:hooks` | ✅ | Pass | exit 0, no warnings |
| Translations | ✅ | Pass | 113 `money.story.*` keys in each of en/he/es, identical sets; every `STORY_COPY` name (99) and every UI key (14) is present; `payments.not_yet_due` and `money.open_detail` in all three; 0 em dashes in added translation lines |
| Browser check (eyal omer plan colours collapsed vs expanded, Tal Omer overdue $242 red, Tal per-meeting CleanUp "Meeting 1, Dec 9 · passed, not marked yet" amber with "Open the booking", light theme; CRM drawer money view; moved meeting) | ⚠️ | Not run | No browser tool available. Still owed by hand, as SA asked |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None found by tests.

#### Edge Cases (nice to fix)
1. Note, not this work: `app/api/stripe/webhook/__tests__/__snapshots__/connectPath.characterisation.test.ts.snap` is modified in the tree (+76 lines, the late period-link read from the plan-payment-keeps-its-booking work). It passes; RM should commit it with that change, not this one.

### Test Outputs / Logs

```text
New tests:        Test Suites: 4 passed, 4 total   Tests: 47 passed
Regression:       Test Suites: 229 passed, 229 total   Tests: 4330 passed   Snapshots: 111 passed
Earlier today:    Test Suites: 49 passed, 49 total   Tests: 603 passed
tsc (touched):    1 hit, pre-existing on main (recordPlanPeriod.ts invoice_id null vs undefined)
lint:hooks:       exit 0
```

### Final Status
- [x] All automated checks pass. Ready for commit once the owner (or QA with a browser) does the read-only Money page and CRM drawer check listed above
- [ ] Issues found — Dev must address before commit

---

**QA re-run on the rebuilt card — 2026-12-11**
**Test mode:** full + regression (owner's rule: nothing else breaks)
**Strategy used:** A (Jest unit / source guards) + B (route and repository tests, mocked Supabase). D (browser) not run: no browser tool in this session.
**Scope since the last QA:** four-band open card, drawer-colour closed row (`rowSummary` / `PART_COLOURS`), refunded / partly refunded / cancelled / plan stopped / cancelled + refunded, `cancelled_by` + `start_time` in the route's bookings select, new `moneyItems.ts` fields.
**Skipped:** build (not asked; `.next` untouched), browser check (no tool)
**Input source:** TL prompt

| Area | Result | Notes |
|---|---|---|
| `lib/payments/__tests__` (incl. `moneyStory.test.ts`: full refund, partial refund, stopped plan, cancelled invoice, voided reissue stays paid, cancelled booking still owing, cancelled + refunded full / partial / none, two-currency refund) | ✅ Pass | 78 suites |
| `app/api/payments/money/__tests__` (route degrade included) | ✅ Pass | 3 suites |
| `components/business-os/money/__tests__` (`theCardTellsTheStory` guard) | ✅ Pass | 2 suites |
| `components/payments/__tests__` | ✅ Pass | 20 suites |
| `lib/business-os/jobs/__tests__` | ✅ Pass | 23 suites |
| `invoiceUnpaid*` gaps tests | ✅ Pass | 2 suites |
| `lib/design-system-v2/__tests__` (theme sheet guard, R1) | ✅ Pass | 7 suites |
| `components/crm/contact-drawer/__tests__` | ✅ Pass | 54 suites |
| Repositories: Scheduling*, SchedulingBooking*, Proposal*, BusinessProfile*, `mutationOrSelect` guard, `moneyTimelineReads`, `planPaymentKeepsItsBooking.repos` | ✅ Pass | 23 suites |
| `app/api/stripe/webhook/__tests__` | ✅ Pass | 17 suites, 111 snapshots passed, none written or obsolete |
| Earlier-today suites (all gaps, google-mail unit, isPackageBooking, aMakeUpDoesNotMakeAPackage, mirrorAfterMakeUp, aMakeUpBecomesTheBookingsMeeting, plan-payment-keeps-its-booking set, clientMessage set incl. receptionist guard) | ✅ Pass | 48 suites, 594 tests |
| Column check | ✅ | `scheduling_bookings.cancelled_by` exists (20260928c, CHECK `client` / `owner` / `system`); `system` or NULL falls back to the neutral "The booking was cancelled." |
| Typecheck, touched/new files | ✅ Pass | Full `tsc --noEmit`, 8 GB heap, completed (1717 diagnostics repo-wide, no OOM). 58 touched/new .ts/.tsx files: 1 hit, `lib/payments/recordPlanPeriod.ts(257,7) TS2322`, same line as main (235 there), not this work |
| `npm run lint:hooks` | ✅ Pass | exit 0 |
| Translations | ✅ Pass | 153 `money.story.*` keys in each of en/he/es, identical sets, no duplicates; every `STORY_COPY` name (132) and every literal UI key in the card is present, no unused extras; 0 em dashes in story keys or added translation lines |
| Browser check (light theme; paid order with voided reissue; cancelled booking owing money; cancelled + refunded 5ec73001; stopped plan; CRM drawer money view; moved meeting; strip after a full load) | ⚠️ Not run | No browser tool. Still owed by hand |

**Bugs:** none. **Performance:** none found. **Edge case (carried):** the stripe webhook snapshot change belongs with the plan-payment-keeps-its-booking commit.

```text
Regression:     Test Suites: 229 passed, 229 total   Tests: 4347 passed   Snapshots: 111 passed
Earlier today:  Test Suites: 48 passed, 48 total     Tests: 594 passed
tsc (touched):  1 hit, pre-existing on main (recordPlanPeriod.ts invoice_id null vs undefined)
lint:hooks:     exit 0
```

- [x] All automated checks pass. Ready for commit once the browser check above is done by hand
- [ ] Issues found — Dev must address before commit

**Before / after the follow-up change.** The run above was taken BEFORE Dev's follow-up (closed row's right side always ORDER VALUE, "you kept" in the tail; `moneyStory.ts` and `MoneyFlowPage.tsx` last written 12:03:36, the tests at 12:04:14). AFTER that change, QA re-ran:

| Area (after) | Result | Notes |
|---|---|---|
| `lib/payments/__tests__/moneyStory.test.ts`, `components/business-os/money/__tests__`, `app/api/payments/money/__tests__` | ✅ Pass | 6 suites, 89 tests |
| Translations | ✅ Pass | 152 `money.story.*` keys in each of en/he/es (one fewer than before, removed in all three), identical sets, no duplicates; all 131 `STORY_COPY` names and 24 literal UI keys present, none unused; 0 em dashes |
| Typecheck: `moneyStory.ts`, `MoneyFlowPage.tsx`, `MoneyOrderStory.tsx` | ✅ Pass | Full `tsc`, 8 GB heap, completed (1717 repo-wide, no OOM); 0 errors in these files |

The other regression suites were not re-run after the change (not asked).

**After the final change** (open card's money box starts with ORDER VALUE, inline dividers; `moneyStory.ts` 12:06:32, `MoneyOrderStory.tsx` and the card guard 12:07:54, `moneyStory.test.ts` 12:07:06). Re-run at 12:08:

| Area (final) | Result | Notes |
|---|---|---|
| `moneyStory.test.ts`, `components/business-os/money/__tests__`, `app/api/payments/money/__tests__` | ✅ Pass | 6 suites, 89 tests |
| Translations | ✅ Pass | 152 `money.story.*` keys in en/he/es, identical, no duplicates, 0 em dashes, nothing missing |
| Typecheck: `moneyStory.ts`, `MoneyOrderStory.tsx`, `MoneyFlowPage.tsx` | ✅ Pass | 0 errors; full run completed, 1717 repo-wide, no OOM |

Edge case (Low, cleanup): `money.story.fig_agreed` ("Agreed") and `money.story.fig_final` ("Final value") are now used nowhere; the card guard asserts the card does NOT use them. Both were added in this work, so they can be dropped from en/he/es.

**After the chronological-steps change** (`moneyStory.ts` and its test 12:12:17, `moneyItems.ts` and the money route 12:10:40, translations 12:11:44). Re-run at 12:13:

| Area | Result | Notes |
|---|---|---|
| `lib/payments/__tests__` (all), `app/api/payments/money/__tests__`, `components/business-os/money/__tests__`, `components/crm/contact-drawer/__tests__` | ✅ Pass | 137 suites, 2251 tests |
| Column check | ✅ | `payment_plan_installments.cancelled_at TIMESTAMPTZ` exists (migration 20260930_installment_cancel_reason); the route's installments select now includes it |
| Translations | ✅ Pass | 155 `money.story.*` keys in en/he/es, identical, no duplicates, 0 em dashes; all 136 `STORY_COPY` names and 22 UI keys present, none unused (the `fig_agreed` / `fig_final` note above is resolved) |
| Typecheck: `moneyStory.ts`, `moneyItems.ts`, money `route.ts`, `MoneyOrderStory.tsx`, `MoneyFlowPage.tsx` | ✅ Pass | 0 errors; full run completed, 1717 repo-wide, no OOM |

## Commit Info

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-11 | Created | Plan and implementation for the Option B money card |
| 2026-12-11 | Every order uses the card | Stray bill beside a plan, several bills, payment requests and drafts told as stories; order value excludes a separate bill |
