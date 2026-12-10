# Workplan: Every meeting chase chases the right meeting

> **Last Updated**: 2026-12-09

## Overview

Every Needs-you gap and every automatic sender that is about a MEETING read `scheduling_bookings.start_time` / `meeting_status`, which is the booking's FIRST hour. The truth lives in `scheduling_meetings` (one row per attempt or session). A meeting-level move (make-up after a missed session, every package session) writes a new meeting and stamps the old one `moved` without touching the booking's clock, so the card asked "Did it happen?" about Nov 26 for booking 122bde3a whose live meeting is Dec 10, and the Dec 10 reminder could never send (ClickUp 1gaepaw0wjg). This workplan moves every meeting chase, and the two meeting senders, onto one shared rule.

**Developer:** Dev
**Branch:** `fix/one-chat-stack` (the folder's current branch; shared with other uncommitted work, nothing staged or committed here)
**Requirement:** owner decision relayed by TL in session (no separate requirement MD)
**Status:** Code Complete (tests written, not run, per the owner's standing rule)

---

## Table of Contents

1. [The shared rule](#1-the-shared-rule)
2. [Gaps: before and after](#2-gaps-before-and-after)
3. [Senders: before and after](#3-senders-before-and-after)
4. [Opening the right session and keeping rows apart](#4-opening-the-right-session-and-keeping-rows-apart)
5. [invoice_unpaid on the business calendar](#5-invoice_unpaid-on-the-business-calendar)
6. [Files](#6-files)
7. [Tests (written, not run)](#7-tests-written-not-run)
8. [Findings not changed](#8-findings-not-changed)
9. [Risks to client-facing sends](#9-risks-to-client-facing-sends)

---

## 1. The shared rule

**File:** `lib/scheduling/meetingFacts.ts` (new; client injected like `appointmentFacts`, every read `.eq('user_id', userId)`)

| Rule | Meaning |
|---|---|
| `moved` | never a meeting; its replacement is beside it |
| unanswered | `meeting_status` null |
| legacy | a booking with NO meeting rows uses the booking's own time and status (old behaviour) |
| read failed | same fallback; never hides a question |

Exports: `readMeetingsForBookings`, `readUnansweredMeetingsBetween` (discovery of bookings whose own clock says nothing: package containers have no `start_time`), `unansweredSlots`, `pastUnansweredSlots`, `upcomingUnansweredSlots`, `nextUpcomingSlot`, `heldSlots`, `isSeries`, `findQueuedMeeting`.

Production evidence relayed by TL (read-only, last 60 days): 31 `meeting_reminder` and 7 `meeting_complete` rows sent; `reminder_24hr_sent` / `reminder_2hr_sent` never set on either table, so the `lead_responses` queue is the only live reminder path. Ordinary reschedules move the booking's clock with the meeting and their reminders went out on time; that path is kept exactly (see §3).

---

## 2. Gaps: before and after

**File:** `lib/business-os/gaps/definitions.ts`

| Gap | Before | After |
|---|---|---|
| `meeting_unmarked` | one row per booking at `start_time` (today's interim fix: earliest unanswered meeting) | ✅ one row per unanswered PAST meeting, each with its own `since` (start) and `staleFrom` (end, else start), `meetingId`, `sessionNumber` on a series. Bookings are also found by their unanswered meetings in the window, so a package container and a series started 4 months ago are asked. 90-day window applied to the meeting's time; scan limit kept; statuses confirmed/pending and booking `meeting_status` null kept. Uses the pass's injected `now`. `waitingOn` per row, unchanged. |
| `meeting_upcoming` | per booking, `start_time >= now` | ✅ one row per upcoming unanswered meeting (`eventAt` = its start, `meetingId`), sorted soonest first, cap 50. Moved meetings and later sessions appear. |
| `intake_outstanding` | booking `start_time` in the next 7 days | ✅ judged by the booking's NEXT upcoming unanswered meeting within 7 days; still one row per booking; `bookingWhen` = that meeting. |
| `meeting_auto_completed` | booking `meeting_status = held` and `outcome_by = system` | ✅ the meetings still carrying the machine's answer (`held` + `outcome_by: system`, closed inside the triage week), one row each at its own hour. Booking test kept as fallback (no meeting rows, failed read, or a sync that failed). |
| `booking_unbilled` | hour-passed check and `since`/`heldAt` from `start_time` / `outcome_at` | ✅ from the latest HELD meeting (its start and `outcome_at`); money logic unchanged; one row per booking. |
| `booking_cancelled` | empty-slot "still ahead" and "client is back" from `start_time` | ✅ ahead = any freed meeting (cancelled or left unanswered) still ahead; "back in the diary" = another booking with an upcoming unanswered meeting. Displayed fields unchanged. No per-session cancellation chase added (see §8). |
| `stage_awaiting_completion` | already reads meetings | unchanged |

**What `auto_complete_meetings` writes** (for `meeting_auto_completed`): a `crm_activities` marker `booking_auto_completed` keyed on the booking (`source_entity_id`), then either `complete(booking, 'system')` (booking `meeting_status: held`, `outcome_by: system`, `outcome_at`, and `syncMeeting` onto the latest meeting) or, since this change, `setMeetingOutcome(meeting, 'held', 'system')` on the one meeting (mirrored onto the booking for package sessions). No migration writes it; the migration `20261006d` only adds the consent column and the queue kind.

---

## 3. Senders: before and after

**Files:** `lib/services/LeadResponseDispatchService.ts`, `lib/business-os/gaps/meetingQueue.ts` (new), `lib/business-os/gaps/automations.ts`, `lib/repositories/LeadResponseRepository.ts`, `lib/services/BookingEmailService.ts`, `lib/services/IntakeReminderService.ts`, `lib/services/InsightActionDispatchService.ts`

| Path | Before | After |
|---|---|---|
| Queue unit for `meeting_reminder`, `meeting_complete` | booking id, one row per booking per kind for ever | ✅ meeting id (`queuesPerMeeting: true` on both registry entries). `lead_responses.entity_id` is a plain uuid with no FK (migration `20260916_lead_response_kinds.sql`; confirmed from migrations, live schema not re-read: no execute_sql tool was available to this agent). Legacy items with no meeting keep the booking. |
| Hand-over from rows already queued per booking | n/a | ✅ sweep skips a meeting an old booking-keyed row covers: pending old row, or one that went out between (this meeting's due time minus 1h) and its start (`legacyReminderCoversMeeting`). Completion: covered only while the old row is pending. |
| `remindAboutMeeting` | booking `start_time`; `appointment_passed` for 122bde3a; gate once per booking | ✅ resolves the meeting first (user-scoped); re-checks unanswered, not moved, still ahead; email names the meeting's hour and files on its attempt; gate entity `meeting:<id>` (`booking_reminder` is once per entity, so the booking key would refuse session 2). Old booking-keyed rows: send for the live meeting at the booking's hour (ordinary reschedules, unchanged behaviour), skip `meeting_moved` when no live meeting is at that hour, skip `superseded_by_meeting_row` when a meeting row exists. A meeting row skips `already_reminded` only for an old row that SENT for this hour, so the two can never both wait. |
| `completeMeeting` | booking clock; `complete(booking)` closes the package | ✅ resolves the meeting; re-checks unanswered and past; marker first (unchanged order, dated by the meeting); `setMeetingOutcome` on that meeting unless it is the booking's own single appointment (no session, booking's hour, the one latest occurrence), where `complete(booking)` keeps the 88 booking readers in step. Old booking-keyed rows answer the earliest started unanswered meeting; no meeting rows = old path. Unreadable meeting read defers. |
| `chaseIntake` (stays per booking) | booking `start_time` | ✅ next upcoming unanswered meeting; email names it (`slot`). |
| `IntakeReminderService` (day before) | booking `start_time` window | ✅ also discovers bookings by unanswered meetings in the window (cross-tenant only within consenting businesses, matched back to the meeting's `user_id`); keeps a booking only if its next meeting is in the window; email names it. |
| Advisor safety-net reminder (`bookingReminder`) | stood down on a booking-keyed row; booking `start_time` | ✅ also stands down on a row for any of the booking's meetings (`hasRowForAny`); names the next unanswered meeting. |
| 24h/2h reminder cron | does not exist (flags never written) | nothing to change |

---

## 4. Opening the right session and keeping rows apart

| Place | Change |
|---|---|
| `GapItem.meetingId` (`types.ts`) | new optional field |
| `app/api/business-os/gaps/route.ts` | passes `meetingId`; `closingAt` looks up the meeting, then the booking |
| `needsYouPresenter.ts` `bookingIdToOpen` | returns the meeting where the row names one (only when a booking is already named) |
| `NeedsYouCard.tsx` | `rowKey` includes the meeting; `openBooking` and `openRecord` pass the meeting as `&booking=`; `holdsFocus` in BookingsTab already matches a meeting id |
| `mostUrgent.ts` | stable tiebreak includes the meeting |

---

## 5. invoice_unpaid on the business calendar

`todayKey` was the UTC date. It is now `businessDateKey(now, user_preferences.timezone)` via `userPreferencesRepository.findTimezone`; unset, unreadable or invalid zone = UTC, exactly the old comparison. ✅

---

## 6. Files

| File | Action |
|---|---|
| `lib/scheduling/meetingFacts.ts` | create |
| `lib/business-os/gaps/meetingQueue.ts` | create |
| `lib/business-os/gaps/definitions.ts` | modify |
| `lib/business-os/gaps/types.ts` | modify |
| `lib/business-os/gaps/automations.ts` | modify |
| `lib/business-os/gaps/needsYouPresenter.ts` | modify |
| `lib/business-os/gaps/mostUrgent.ts` | modify |
| `lib/repositories/LeadResponseRepository.ts` | modify (two additive read methods) |
| `lib/services/LeadResponseDispatchService.ts` | modify |
| `lib/services/BookingEmailService.ts` | modify (two optional options) |
| `lib/services/IntakeReminderService.ts` | modify |
| `lib/services/InsightActionDispatchService.ts` | modify |
| `app/api/business-os/gaps/route.ts` | modify |
| `components/business-os/insight/NeedsYouCard.tsx` | modify |

---

## 7. Tests (written, not run)

| File | Covers |
|---|---|
| `lib/business-os/gaps/__tests__/meetingUnmarked.test.ts` | extended: single meeting, moved, series with two unmarked sessions, container, 90-day window on the meeting, legacy, failed read. Today's interim describe updated (rows need ids; "all answered" now asks nothing) |
| `lib/business-os/gaps/__tests__/meetingChasesReadTheMeeting.test.ts` | new: `meeting_upcoming`, `intake_outstanding`, `meeting_auto_completed`, `booking_unbilled`, `booking_cancelled` |
| `lib/business-os/gaps/__tests__/meetingQueue.test.ts` | new: hand-over rule |
| `lib/business-os/gaps/__tests__/aMeetingRowOpensItsMeeting.test.ts` | new: navigation |
| `lib/business-os/gaps/__tests__/notDueIsNotLate.test.ts` | extended: business calendar date |
| `lib/services/__tests__/meetingQueueDispatch.test.ts` | new: moved meeting reminded at the new hour; series sessions each reminded; auto-complete marks one session; legacy booking-keyed rows still dispatch; sweep queues per meeting |
| `lib/services/__tests__/intakeReminderReadsTheMeeting.test.ts` | new |
| `components/crm/contact-drawer/__tests__/meetingStepNamesTheDay.guard.test.ts` | updated (QA finding): the drawer's meeting step reads `currentSlot` (earliest unanswered attempt, else the booking); still asserts the step names the date, weekday, year and range |

---

## 8. Findings not changed

| Finding | Why not changed |
|---|---|
| A single session cancelled inside a running package (`cancelMeeting` / `setMeetingOutcome('cancelled')`) is chased nowhere: `booking_cancelled` reads only `status = 'cancelled'` bookings | Owner said not to invent a per-session cancellation chase |
| "Not now" hides are stored per (gap, contact, entity) in `owner_reactions`; hiding one session's row hides the booking's other rows of the same gap until the next business day | Changing it alters a stored key read by the learning loop; needs SA |
| `mirrorSessionOutcome` ignores meetings with no `session_number`, so a meeting-level answer on a single appointment does not move the booking's `meeting_status`. The auto-complete therefore keeps `complete(booking)` for that case | Repository behaviour used by many readers |
| `meeting_upcoming` enrichment `reminderDayBeforeSent` reads the booking flags, which are never written | Dead columns; out of scope |
| `setMeetingOutcome` emits no `booking.completed` event, so an auto-completed package session is not counted by event-based metrics | Same as the owner's own per-session answer today |
| `meeting_upcoming` count is now per meeting (more rows on the advisor's "appointments the reminder would cover") | Intended by the per-meeting rule |

---

## 9. Risks to client-facing sends

| Risk | Mitigation |
|---|---|
| Double reminder at deploy for an appointment already reminded by a booking-keyed row | Sweep hand-over check plus dispatch re-check (§3). Residual: an owner who SHORTENED the lead time (48h to 24h) between the old send and now can get one repeat; transition-only |
| New reminders now go out for make-ups, rescheduled-after-queue meetings and package sessions | Intended; each re-checks at send time that the meeting is unanswered, not moved, and ahead |
| Intake chase and day-before reminder now reach package containers and make-ups | Intended; email names the meeting's hour, not the purchase date |

---

## SA Review Notes

**Code Review by SA, 2026-12-09**
**Status:** 🔄 Fix Required (approved with conditions: B1, B2 and S1 to S3 before QA; S4, S5 and nits may ride along)

Scope: the meeting-chase change only. The other uncommitted work in `definitions.ts` and `BookingsTab.tsx` (Needs-you open links, advisor freshness F-2a), and the invoice-reminder files, are not judged here. Read-only review; tests not run (owner rule), so QA runs them.

What is right: one shared rule (`meetingFacts.ts`), every read `.eq('user_id', …)`, legacy and failed-read fallbacks that never hide a question, per-meeting queue rows with send-time re-checks (unanswered, not moved, still ahead or past), the namespaced gate key, and the mutual hand-over between booking-keyed and meeting-keyed reminder rows (legacy stands down for a live meeting row; meeting row stands down only for a legacy row that SENT). A meeting id from another tenant resolves to nothing and falls to `booking_gone`. `actsWithinHours: 48` stops the new discovery (sessions up to 90 days old) from causing an auto-complete backlog. No `console.*`, no new copy, no em dash in copy.

### Code Review Comments

1. **B1** `components/business-os/insight/NeedsYouCard.tsx:2588, 2681` (with `definitions.ts` meeting_unmarked / meeting_auto_completed rows): the card's "It went ahead" / confirm and "No-show" still post to `/api/scheduling/bookings/{entityId}/complete` and `/no-show`, and `entityId` is still the booking. This change now puts rows on the card for package sessions (containers are found by their meetings) and for make-ups. On a package, `complete(booking)` marks the whole package held, and `billSessionOnCompletion(bookingId)` without a meeting refuses as ambiguous. `no-show` sets the booking's `meeting_status`, which takes every later session out of every chase and reminder (all of them filter on `meeting_status IS NULL`). On a make-up whose hour is not the booking's (122bde3a), `complete(booking)` runs `syncMeeting` at the booking's hour, which `move_meeting`s the live attempt back to Nov 26. The dispatcher's own `answeredThroughBooking` already states that rule; the card has to obey it too. **Fix:** compute it on the server (move `answeredThroughBooking` into `meetingFacts.ts` so the dispatcher and the definitions share it), set e.g. `answersThroughBooking` on each per-meeting GapItem, pass it through the gaps route, and host the booking-level primary or no-show only when it is true or there is no `meetingId`. Otherwise fall back to `mark_meeting` navigation, which opens the drawer focused on that meeting, where sessions use the meeting route. Add a presenter or card test. Priority: High (blocker)
2. **B2** `lib/services/LeadResponseDispatchService.ts:565` with `lib/repositories/SchedulingRepository.ts:1801-1818` (`setMeetingOutcome` `.is('meeting_status', null)`): a meeting the clock marks held through `setMeetingOutcome` cannot then be confirmed or corrected. The owner's meeting outcome route answers `alreadyRecorded: true` (success, and nothing changes) for both held and no_show, so `outcome_by` stays `system`. The `meeting_auto_completed` row then stays for the full 7 days, with no answer that removes it and no way to record the no-show it exists to catch. The gaps route comment (around line 440: "the seven-day triage row already lets the owner correct an auto-completed meeting") stops being true. **Fix (pick one):** (a) let `setMeetingOutcome` overwrite only `meeting_status = 'held' AND outcome_by = 'system'` when `by` is owner or client (a conditional `.or(...)`, still atomic). The auto answer never billed, so an owner's held then bills once through the route and a no-show bills or waives as usual. Add a test. Or (b) for this release, auto-complete only where `answeredThroughBooking` is true, and skip other targets with `reason: 'needs_owner'` so `meeting_unmarked` keeps asking. (b) is smaller; (a) is the target. Priority: High (blocker)
3. **S1** `lib/business-os/gaps/meetingQueue.ts:64-68`: `legacyReminderCoversMeeting` counts a `skipped` or `failed` booking-keyed row as having gone out (`sent_at ?? next_attempt_at ?? created_at`). Example: a legacy row skipped `meeting_moved` (nothing sent) for a meeting moved up to 24h earlier, or up to 1h later, has its due time inside the new meeting's window. The sweep then never queues the new meeting, and the client gets no reminder. The dispatcher side already requires `status === 'sent'`. **Fix:** cover only `pending` / `processing`, or `sent` with a parseable `sent_at`; drop the `next_attempt_at` / `created_at` fallbacks. Add the skipped case to `meetingQueue.test.ts`. Priority: High
4. **S2** `lib/services/InsightActionDispatchService.ts:~1252`: the advisor's safety-net reminder still claims the gate on the booking id, and the standing reminder now claims `meeting:<id>`. The once-per-entity claim that made the two exclusive ("a second reminder for the same booking from any sender is refused", comment at ~1245) no longer joins them. Example: the safety net reminds while the automation is off, the owner switches it on, the sweep queues that meeting, and its gate sees no claim, so the client gets a second reminder. In the other direction, `hasRowForAny` over ALL the booking's meetings lets a row for a past session silence the safety net for the next one. **Fix:** when a meeting is named, gate on `meetingGateKey(next.meetingId)`, and limit the stand-down to `[booking.id, next.meetingId]`. Priority: High
5. **S3** `lib/repositories/LeadResponseRepository.ts` `findRowFor` (returns null on error) and `hasRowForAny` (ignores `error`, returns false, logs nothing): both are stand-down checks in front of a client send, and both fail open. If a legacy row and a meeting row drain together and one read errors, both send. **Fix:** return a tri-state (`{ ok: false }` on error). In `remindAboutMeeting` / `legacyReminderSlot`, defer (`{ deferred: true }`) when unreadable; in the safety net, stand down when unreadable. In the sweep, fail-open is acceptable because the dispatcher re-checks. Priority: Medium-High
6. **S4** `lib/services/LeadResponseDispatchService.ts:~412-425` `legacyCompletionTarget`: picks the earliest unanswered meeting with `start <= now`, so a booking-keyed completion row can mark a session that started minutes ago held, skipping the 12-hour wait the owner relies on. This affects only rows pending at deploy. **Fix:** require `(end ?? start) + delayHours <= now` (the automation's `delayHours`). Priority: Low
7. **S5** `lib/business-os/gaps/meetingQueue.ts:33` and `LEGACY_COVER_SLACK_MS`: a SENT legacy reminder covers a meeting moved up to 1h later (10:00 to 10:30), so the client keeps the old hour. Transition-only. Accept, or narrow the later side of the slack to 0. Priority: Low
8. `lib/business-os/gaps/needsYouPresenter.ts` `CardTarget ='client'`: a space was lost. Priority: Low (nit)
9. `app/api/business-os/gaps/route.ts:1046`: the booking-keyed fallback puts a legacy pending completion's closing time on EVERY session row of that booking, though it answers only the earliest. Priority: Low (nit)

### Rule 1 / patterns
- `lib/scheduling/meetingFacts.ts` does direct Supabase reads outside `lib/repositories/`. Accepted: client-injected and user-scoped, with the `appointmentFacts` precedent. `IntakeReminderService.findDueByMeeting` follows the file's own `findDue`: cross-tenant only within consenting businesses, matched back to the meeting's `user_id`. Accepted. New direct calls in `definitions.ts` follow the existing pattern there. Not new patterns.

### Rulings on the Developer's open items
| Item | Ruling |
|---|---|
| "Not now" hides keyed per (gap, contact, entity) hide a booking's other session rows until the next business day | **Accept now, follow-up.** A snooze that returns the next day hides nothing permanently. Follow-up: an additive meeting component in the reaction key, agreed with the learning-loop owner, so stored keys and the loop's readers migrate together. |
| `mirrorSessionOutcome` ignores meetings with `session_number` null | **Accept now, follow-up.** Not a regression: such a booking already read as unanswered. The dispatcher routes the single appointment at the booking's hour through `complete(booking)`. Follow-up (repository change with its own tests): mirror the latest live attempt of a non-session booking, so a meeting-level answer on a make-up moves the booking's `meeting_status`. Needed before the drawer or card send non-session make-ups to the meeting route. |
| `setMeetingOutcome` emits no `booking.completed` | **Accept, follow-up.** Same as the owner's per-session answer today. Follow-up: a session-level event for event-based metrics, one change for both paths. |
| `meeting_upcoming` count now per meeting | **Accept.** Reminders are per meeting now, so "appointments the reminder would cover" should count meetings. |

### Tests
The cases assert behaviour (send target, gate key, `setMeetingOutcome` versus `complete`, queue entity), and the fake DB applies the `eq`, `in` and `is` filters, so they can fail. Missing, and each one would catch a finding above:
- a skipped legacy reminder whose due falls in the new window does NOT cover the meeting (S1)
- a legacy row and a meeting row drained in one batch: exactly one send; and a read error defers (S3)
- the safety net names the next meeting and gates on `meeting:<id>` (S2); `InsightActionDispatchService` has no test for this change at all
- the card does not host booking-level complete or no-show on a session or make-up row (B1)
- a system-held session can be confirmed or corrected (B2, option a), or is skipped (option b)
- a queued entity id that is another owner's meeting resolves to `booking_gone` (the fake supports it, so this costs one case)
- the legacy completion target respects the 12h delay (S4)

### Follow-ups (outside this change)
- F1: the drawer marks a NON-numbered meeting through `complete(booking)`. Where that meeting's hour is not the booking's, `syncMeeting` `move_meeting`s it to the booking's hour. This was there before this change; check whether any make-up path creates a non-numbered meeting off the booking's hour.
- F2: auto-completing a per-session meeting never bills its stage (neither did the old path). Confirm `booking_unbilled` surfaces a system-held session with a pending stage, or rely on B2 (a): the owner's confirmation bills it.
- F3: a booking-level reschedule into the lead window queues the reminder at once, minutes after the reschedule confirmation. Intended per §9; watch it in the pilot.

### Code Approved for QA: No. Yes once B1, B2 and S1 to S3 are fixed and their tests added. SA re-review of those diffs only.

---

## SA Review Fixes (round 2, Dev, 2026-12-09)

Tests written, not run (owner rule). Every item below is fixed; SA re-review of these diffs.

| # | Fix | Where | Test |
|---|---|---|---|
| B1 ✅ | `answersThroughBooking` moved into the shared helper; each per-meeting row of `meeting_unmarked` (only on a full meeting read) and `meeting_auto_completed` carries it; the gaps route passes it; the card hosts "It went ahead" / confirm and offers "No-show" on the booking routes only when `bookingLevelAnswerFits` (no meeting, or the flag is true). Otherwise the primary falls back to `mark_meeting`, which opens the drawer on that meeting | `lib/scheduling/meetingFacts.ts:358`; `definitions.ts:3327`, `:3550`; `types.ts:466`; `route.ts:1016`; `needsYouPresenter.ts:115`; `NeedsYouCard.tsx:2500`, `:2660` | `aMeetingRowOpensItsMeeting.test.ts` (rule and card source guard); `meetingUnmarked.test.ts` (single true, session false, make-up false, legacy absent) |
| B2 ✅ | Option (a): `setMeetingOutcome` lets an owner or client answer replace exactly `held` + `outcome_by: 'system'`, in the one conditional UPDATE; the clock never overwrites anything | `SchedulingRepository.ts:1836-1837` | `lib/repositories/__tests__/SchedulingRepository.personAnswersOverTheClock.test.ts` (held and no-show corrections, client answer, owner/client/moved never overwritten, clock never overwrites) |
| S1 ✅ | Only pending/processing, or `sent` with a real `sent_at`, cover; skipped and failed never; no fallback to the due time | `meetingQueue.ts:67` | `meetingQueue.test.ts` (skipped, failed, sent without `sent_at`) |
| S2 ✅ | Safety net gates on `meeting:<id>` when a meeting is named; stands down only for `[booking.id, next.meetingId]` | `InsightActionDispatchService.ts:1250`, `:1302` | `InsightActionDispatchService.test.ts` "the safety-net reminder, per meeting" |
| S3 ✅ | `findRowFor` returns `{ ok, row }` / `{ ok: false }`; `hasRowForAny` returns `{ ok, found }`; both log with Pino. Reminder dispatcher defers on an unreadable check; safety net stands down; sweep fails open (dispatcher re-checks) | `LeadResponseRepository.ts:495`, `:531`; `LeadResponseDispatchService.ts:623`, `:697`, `:715`, `:1304`; `InsightActionDispatchService.ts:1250` | `meetingQueueDispatch.test.ts` "the hand-over is exact" (legacy and meeting row in one batch send once, both orders; read errors defer); safety-net unreadable case |
| S4 ✅ | Legacy completion target needs `(end ?? start) + delayHours <= now` (`delayHours` from the registry) | `LeadResponseDispatchService.ts:397` | `meetingQueueDispatch.test.ts` "respects the wait" |
| S5 ✅ | No slack before a meeting's due moment: a sent old reminder never covers a meeting moved later | `meetingQueue.ts:67` | `meetingQueue.test.ts` (10:00 to 10:30 case) |
| Nit ✅ | `CardTarget` spacing | `needsYouPresenter.ts:123` | n/a |
| Nit ✅ | An old booking-keyed completion's closing time shows on the booking's earliest session row only | `route.ts:860`, `:1066` | n/a (route serializer) |
| Extra ✅ | Another account's meeting id as a queue entity ends `booking_gone` | existing scoping | `meetingQueueDispatch.test.ts` "what a queued id may reach" |

### Invoice items added to this round (invoice SA review)

| Item | Fix | Where | Test |
|---|---|---|---|
| Business date in `sendInvoiceChase` ✅ | "Not due yet" compares with the business's calendar date (`user_preferences.timezone`, `businessDateKey`); UTC when unset | `InsightActionDispatchService.ts:614` | `InsightActionDispatchService.test.ts` "on the business calendar" (Los Angeles due-day refusal) |
| Agent statement window ✅ | `agentStatementStartsAfter` = max(last overdue milestone, `AGENT_TAIL_STARTS_AFTER_DAYS`) imported from `senderOrder.ts`, same as `invoiceChaseOrder`; reads the business's `payment_overdue_reminder_days` on the consent read; boundary on the business calendar | `InsightActionDispatchService.ts:312`, `:776` | `agentStatementStartsAfter` cases ([3,7] is 7, [3,10] is 10, never below 7) |
| Comments ✅ | "1, 3 and 7" wording replaced with: chaser 3 days before, due day, overdue 3 and 7; collection agent from day 8; never two invoice emails to one client within 3 days | `definitions.ts` invoice_unpaid comments; `automations.ts` chase_quotes note; `InsightActionDispatchService.ts` cooldown note | n/a |

### SA round 2 condition

| # | Fix | Where | Test |
|---|---|---|---|
| C1 ✅ | When a meeting row is checked against an old booking-keyed reminder that SENT, the meeting's due moment is its start minus the owner's `meeting_reminder_hours_before`, computed by the sweep's own `whenDue` (reused, not copied), never the row's `next_attempt_at`. An unreadable lead time defers the row | `LeadResponseDispatchService.ts:698-722` | `meetingQueueDispatch.test.ts` "the due moment is the meeting's, not the row's" (row retried to -0.5h, old row sent on time at -4h: no send) |

### Agent cadence (owner decision 2026-12-09)

| Item | Fix | Where | Test |
|---|---|---|---|
| Agent weekly cadence ✅ | The 7-day per-client window in `sendInvoiceChase` counted the milestone chaser's reminders too, so the chaser's day-7 reminder pushed the agent's first statement to day 14. It now counts only the agent's OWN statements (`agentsOwnStatements`: `metadata.via: 'invoice_chase'`, not a person's press); the cross-sender spacing is the pre-send gate's 3 days (not duplicated). Statements now also record `metadata.sender`. Result: chaser day 7, agent's first statement day 10 at the earliest, then weekly | `InsightActionDispatchService.ts` `agentsOwnStatements`, the history read, `metadata.sender` | `InsightActionDispatchService.test.ts` "the agent cadence" (day 10 not held back by the chaser's day 7; day 12 refused after the agent's own day 10; an owner press does not count) |

Note for SA: the history read is a direct `supabaseServer` read scoped by `user_id`, because `PaymentReminderRepository`'s history methods select only the id and that file belongs to the invoice Developer. A repository method returning `metadata` would be the clean home once that file is free.

### invoice_unpaid: who is chasing (owner-reported, 2026-12-09)

| Item | Status | Where | Test |
|---|---|---|---|
| Bug 1, wrong handler ✅ | `coveredByAgent` bounds only the agent's end, and was checked before the chaser test, so days 3 and 5 read "agent". An invoice is now the agent's only when `overdueDays > agentStatementStartsAfter(this business's milestones)`; inside the chaser window it falls through to `chaserWillSendAgain` as before. `coveredByAgent` itself is unchanged for every other gap. The rule moved to a new pure module `lib/business-os/jobs/agentStatements.ts` (`agentStatementStartsAfter`, `isAgentStatement`), now shared by `InsightActionDispatchService` (which re-exports both under its existing names and keeps `Math.max(..., AGENT_TAIL_STARTS_AFTER_DAYS)` at the use site for the invoice guard) | `definitions.ts` `agentStartsAfter` and the agent test in the `invoice_unpaid` loop | `invoiceUnpaidChaserBeforeAgent.test.ts` (the owner's four invoices: day 3 and day 5 chaser, day 12 agent; day 7 chaser, day 8 agent; the old end-only rule would have said agent for day 3) |
| Bug 2, agent's next date ✅ | Owner: keep as built. The agent date is the first agent run (`next_run`, or a later run by its catalogue cadence) on or after: the invoice's own agent window opening (due + agent start + 1 day), the agent's OWN last statement to the client + 7 days (`isAgentStatement`), and anyone's last invoice email to the client + 3 calendar days from 08:00 business time (`nextAllowedInvoiceEmailDay`, the gate's helper). It counted every send + 7 days, so the owner's Dec 6 press dated every invoice Dec 13. History from the existing all-types `payment_reminders` read (user-scoped), over the client's late invoices | `definitions.ts` client aggregates after `agentStartsAfter`, the agent next-chase block, helpers `runStepMs` / `firstRunOnOrAfter` | `invoiceUnpaidChaserBeforeAgent.test.ts` "the next date on each invoice" (agent Dec 10, not Dec 13; agent's own Dec 7 statement gives Dec 17) |
| Chaser's next date under the 3-day spacing ✅ | A milestone inside the client's 3-day window shows the first allowed day | `definitions.ts` `nextReminderAt` | same file (day-3 milestone pushed from Dec 9 to Dec 11 by a Dec 8 email) |

### Rulings carried as follow-ups
"Not now" key per meeting, the mirror for non-session make-ups, a session-level event, and F1 to F3 stay as SA listed them; none is in this diff.

---

## SA Re-review (round 2), 2026-12-09

**Status:** ✅ Code Approved for QA, with conditions (C1 to C3 below; none blocks QA starting)

Read-only re-review of the round-2 diffs only. Nothing was run; the tests in the round-2 table are QA's to run.

| Item | Verdict | Notes |
|---|---|---|
| B1 | ✅ | `answersThroughBooking` is shared (`meetingFacts.ts:358`) and the dispatcher uses it too (`LeadResponseDispatchService.ts:546`). The rows carry it (`definitions.ts:3327`, false when the meeting read failed, which is the safe answer; `:3550`), and the route passes it (`route.ts:1016`). The card hosts the booking-level primary and no-show only when `bookingLevelAnswerFits` (`needsYouPresenter.ts:115`, `NeedsYouCard.tsx:2500`, `:2660`). Otherwise the primary falls back to `mark_meeting` with an honest label, which opens the drawer on that meeting. An unknown flag counts as a no. |
| B2 | ✅ | One conditional UPDATE (`SchedulingRepository.ts:1836-1837`): a person may replace exactly `held` with `outcome_by = system`; the clock still writes only into an empty status. **Billing:** no system path bills (the dispatcher and `scheduling-plugin-executor` `complete(…, 'system')` never call `billSessionOnCompletion`). So the owner's `held` over the clock's bills once through the meeting route (the stage's own claim), and a second press is refused because `outcome_by` is now `owner`. A no-show correction lands on a stage that was never billed, so no billed held is left behind: it bills, or `releaseStage` voids, exactly as a first answer would. A person's `cancelled` over the clock voids the pending stage, which is also correct. |
| S1 / S5 | ✅ | `meetingQueue.ts:67`: only pending/processing, or `sent` with a real `sent_at`, between the due moment and the start. Skipped and failed rows never cover. |
| S2 | ✅ | Gate on `meetingGateKey(next.meetingId)` (`InsightActionDispatchService.ts:1302`); stand down for `[booking.id, next.meetingId]` (`:1250`); an unreadable check stands down. The booking-keyed `hasRowFor` stand-down above it still covers old rows. |
| S3 | ✅ | Tri-state `findRowFor` / `hasRowForAny`, logged with Pino (`LeadResponseRepository.ts:495`, `:531`). Both reminder dispatcher paths defer when the check is unreadable (`LeadResponseDispatchService.ts:623`, `:697`, `:715`); the sweep fails open, which is acceptable because the dispatcher re-checks. |
| S4 | ✅ | `(end ?? start) + delayHours <= now`, with `delayHours` from the registry (`LeadResponseDispatchService.ts:397`). |
| Nits | ✅ | `CardTarget` spacing; the closing time now shows on the earliest session row only. |
| Invoice: business date | ✅ | `InsightActionDispatchService.ts:614`: the due-day test uses `user_preferences.timezone` and is UTC when unset (CLAUDE.md § Currency & Timezone). |
| Invoice: agent window | ✅ | `agentStatementStartsAfter` (`:312`) = `max(last milestone, AGENT_TAIL_STARTS_AFTER_DAYS)`, the same formula as `invoiceChaseOrder` (`senderOrder.ts:128`). The boundary at `:776` / `:821` means `due_date < today - N`, so with [3, 7] the agent lists day 8 onward. |

### Conditions
- **C1 (Low)** `LeadResponseDispatchService.ts:~706` passes `dueAt: new Date(row.next_attempt_at ?? row.created_at)`. Now that there is no slack before the due moment, a meeting row whose `next_attempt_at` was pushed later by a defer or a retry reads a legacy reminder sent on time as "too early", and does not stand down. That needs a sent legacy row and a meeting row for the same hour at once, which the sweep normally prevents, so the window is narrow. **Fix:** take the due moment from the meeting (`whenDue` for the meeting's start and the owner's lead hours, as the sweep does), not from the row's retry clock. Can follow in the next commit.
- **C2 (QA)** The B2 repository test fakes `.or()` by matching the exact string. QA should confirm once against a real account that `meeting_status.is.null,and(meeting_status.eq.held,outcome_by.eq.system)` is accepted by PostgREST and matches as intended. Also check by hand that the drawer still OFFERS the held / no-show controls on a session it shows as "Marked automatically", so B2 can be reached from the UI and not only through the API.
- **C3 (release)** `agentStatementStartsAfter` depends on `overdueMilestones.ts` and `senderOrder.ts`, both being changed by the parallel invoice-reminder work (the [3, 7] default). Ship the two changes together, or confirm the HEAD defaults give the same day-8 boundary.

### Code Approved for QA: Yes (conditions above)

## QA report: meeting chases + invoice reminders (full run)

**QA, 2026-12-09**
**Test mode:** full · **Strategy:** A + B (Jest, mocked Supabase seams), static review of the migration SQL · **Focus:** all · **Skipped:** live checks (no DB writes allowed; localhost is production), `next build` (breaks the owner's dev server) · **Input source:** coordinator brief
**Scope covered:** this workplan and its sibling (meeting chases `BUSINESS_OS_MEETING_CHASES_WORKPLAN.md`, invoice reminders `BUSINESS_OS_INVOICE_REMINDERS_NEVER_EARLY_WORKPLAN.md`), shipping as one PR, plus the earlier QA-passed items (advisor freshness workplan).

### Verdict: FAIL (one High bug open; see Bugs)

### Full suite (`npm test`, one run, 2026-12-09)
| | Passed | Failed | Skipped | Total |
|---|---|---|---|---|
| Suites | 2426 | 17 | 8 | 2451 |
| Tests | 58327 | 125 | 64 | 58516 |

No test reached the network: zero "Blocked a network connection" refusals from `tests/jest-no-network.ts` in the output; `tests/jest-no-network.guard.test.ts` passed.

| Failing suite | First assertion | Cause |
|---|---|---|
| `lib/services/__tests__/InsightActionDispatchService.test.ts`, `oneChasePerInvoicePerWeek.test.ts`, `lib/business-os/jobs/__tests__/gateTenantIsolation.test.ts` | Suite failed to run: `SyntaxError: Identifier 'facts' has already been declared` (`InsightActionDispatchService.ts` `bookingReminder`, a `const facts` shadowing the `facts?: HandlerFacts` parameter) | Meeting chases (S2 safety net). **Fixed by the coordinator during the run** (local renamed `meetingFacts`). Re-run against the current code: these 3 plus every other suite importing the service (11 suites, 778 tests) pass |
| `lib/repositories/__tests__/mutationOrSelect.guard.test.ts` | offenders `["lib/repositories/SchedulingRepository.ts#setMeetingOutcome:1805 (.update)"]`, expected `[]` | Meeting chases B2. **Real bug, see Bug 1** |
| `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts` (1 of its cases) | `copyStatesOverdueDays('...on days 1, 3 and 7.', [3,7], 'en')` expected `false`, received `true` | Invoice reminders. Test helper too loose, see Bug 2. The real copy checks in the same suite pass |
| `lib/services/__tests__/oneUmbrellaForInvoiceChasing.guard.test.ts` (3 cases) | expected substring `select('chase_invoices_enabled')`; expected substring `findRecentByContact(` | Both workplans: stale against intended, documented changes (consent read also takes `payment_overdue_reminder_days`, agent statement window; history read moved to `findRecentOverdueForClient`, A-R1 / D15). **QA updated the test** to the new names with the same rules (contact key, invoice fallback, consent read before the invoice). Now 20/20 pass |
| `lib/agentkit/v4/__tests__/v4-generator.test.ts`, `lib/agentkit/v6/compiler/__tests__/LogicalIRCompiler.test.ts`, `lib/agentkit/v6/logical-ir/schemas/__tests__/validation.test.ts`, `lib/agentkit/v6/translation/__tests__/IRToNaturalLanguageTranslator.test.ts`, `lib/orchestration/__tests__/IntentClassifier.test.ts`, `lib/orchestration/__tests__/TokenBudgetManager.test.ts` (5 s timeouts), `lib/pilot/__tests__/ConditionalEvaluator{,.contains_any}.test.ts`, `lib/pilot/__tests__/StructuredTransforms{,.wp33,.wp37}.test.ts` | e.g. `result.success` false; `context.isConditionalCoercionEnabled is not a function`; webhook icon mismatch | Pre-existing: nothing under `lib/agentkit`, `lib/pilot` or `lib/orchestration` is changed in the folder, and none fails on a missing module, so the chat removal does not reach them |

No failure was caused by the chat removal.

### The tests the brief named
All present and passing on the current code: `gaps/__tests__/{meetingUnmarked, meetingChasesReadTheMeeting, meetingQueue, aMeetingRowOpensItsMeeting, notDueIsNotLate}`; `services/__tests__/{meetingQueueDispatch, intakeReminderReadsTheMeeting, PaymentReminderService.neverEarly, PaymentReminderService.settledGuard, serverDueDateUsesBusinessCalendar.guard}`; `InsightActionDispatchService` and `oneChasePerInvoicePerWeek` (after the coordinator's fix; failed to parse before it); `repositories/__tests__/{SchedulingRepository.personAnswersOverTheClock, PaymentReminderRepository}`; `payments/__tests__/reminderTiming`; `jobs/__tests__/clientSpacing`; `payments/__tests__/invoiceDueDateUsesBusinessTerms.guard`; `contact-drawer/__tests__/{meetingStepNamesTheDay, theMeetingStepShowsTheHourToCome, aPlanRefundIsCounted}.guard`; `book/manage/[token]/__tests__/thePortalWaitsForThePaymentToLand.guard`; `migrations/__tests__/migrationNumberUnique.guard`. **Exception:** `payments/__tests__/reminderScheduleIsOneSchedule.guard` fails one negative-fixture case (Bug 2).

### Typecheck
`tsc --noEmit -p .` completed (no OOM or V8 trace): 1,720 errors, the baseline. In files changed by the scopes in this PR:
| File | Error | Cause |
|---|---|---|
| `lib/business-os/gaps/__tests__/enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` :77, :104 | TS2554 `gap.find(USER, NOW)` expected 3 arguments (`coverage`) | Earlier scope (advisor freshness F-2a), new test file. Runs green; Low |
| `lib/services/__tests__/PaymentReminderService.spacing.test.ts` :65 | TS2554 `new PaymentReminderService()` expected 1 argument | Pre-existing line (constructor unchanged since HEAD; the diff touched other lines) |

No type errors in any production file of the meeting chases or invoice reminders work. `npm run lint:hooks`: clean. `npm run typecheck:bos-llm`: FAILED, 4 new errors, all in the other session's chat "ask when unsure" work (`chat-v4/__tests__/route.ask.test.ts`, `bizql/__tests__/askClassPrefixes.guard.test.ts`, `bizql/planner/validatePlan.ts` :3789, :3823), none in this scope. `npm run test:bos-entitlements` (no entitlements import in the diff; run for completeness): 1 failure, `mutationOrSelect.guard` (Bug 1).

### Migration 20261157
The migration, pre-check, checker and rollback agree: new defaults `{3}` / `{3,7}`; only rows holding exactly `{3,1}` / `{1,3,7}` move; a post-condition `DO` block raises unless both stored defaults read `'{3}'::integer[]` / `'{3,7}'::integer[]` and no old list remains. The pre-check gates on the old defaults (rows 3, 4) with info row 11 (empty lists); the checker's rows 1 to 4 compare the exact stored expressions. `reminderScheduleIsOneSchedule.guard` sections 1 to 4 pass: the newest migration's defaults equal `DEFAULT_DAYS_BEFORE_DUE = [3]` and `DEFAULT_OVERDUE_DAYS = [3, 7]`, `clientReminderDays()` is `[-3, 0, 3, 7]`. 20261157 is the newest number and `migrationNumberUnique.guard` passes. Not applied (no DB writes).

### Bugs (must fix before commit)
1. **Owner/client meeting answers will fail on production PostgREST** (High). File: `lib/repositories/SchedulingRepository.ts` `setMeetingOutcome` (~:1830). For a person's answer, the UPDATE now carries `.or('meeting_status.is.null,and(meeting_status.eq.held,outcome_by.eq.system)')` AND `.select('id, booking_id, session_number, start_time')`. Production PostgREST rejects that exact shape with `42703 column ... does not exist` when the `.or` names a column outside the select list (proven live 2026-09-29; the guard header). `meeting_status` and `outcome_by` are not selected, so every held / no-show / cancelled press from the owner or a client would return an error: meetings could not be marked at all. This is the risk SA condition C2 asked QA to check live; the repository guard catches it statically. Jest mocks cannot see it.
   - Expected: the guard passes; one conditional write that still returns the row.
   - Fix options for Dev (SA to pick): add `meeting_status, outcome_by` to the select list (the condition the guard's one exemption meets, but the exemption list says "add nothing here"), or do the compare-and-swap with `{ count: 'exact' }` and no `.select`, then read the row in a second, user-scoped select. Either way, check against a real account once (C2).
2. **Copy guard cannot catch the old "1, 3 and 7" wording** (Medium, test only). File: `lib/payments/__tests__/reminderScheduleIsOneSchedule.guard.test.ts` `copyStatesOverdueDays` (:121). The boundary `(^|[^\d,])` accepts the space in ", 3 and 7", so "days 1, 3 and 7" counts as stating `[3, 7]`. Today's copy is right, but a revert to the old copy would pass. Expected: the negative fixture at :319 returns `false`. Fix: also refuse a digit-comma-space prefix (for example a lookbehind `(?<![\d,]\s?)`). QA did not change it, because it is a defect in the guard, not a stale expectation.

### Edge cases (nice to fix)
1. `enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` calls `gap.find` without the `coverage` argument (TS2554, twice). Runs green.

### Not verifiable here
SA C2 live PostgREST check and the drawer reachability check by hand; the migration apply and the checker's after-state; the R3 owner confirmation. All need production access or the owner.

### Final Status
- [ ] All acceptance criteria pass, ready for commit
- [x] Issues found: Dev must fix Bug 1 (High) and Bug 2 (Medium) before commit; then re-run `mutationOrSelect.guard` and `reminderScheduleIsOneSchedule.guard`

---

## Impact audit: wording and dates

**SA, 2026-12-09.** Read-only audit of the meeting-chases and invoice-reminders changes together, as they ship together. Asked by the owner: "check the emails wording and how we calculate dates; make sure all is intact." Nothing run, nothing written outside this section. **Not checked against live data:** no `execute_sql` tool was available to this agent, so these were not counted: businesses west of UTC (`user_preferences.timezone`), pending `upcoming_due` rows, and intake chases sent for meetings more than a day away. QA or the coordinator can count them read-only.

This section is the same in both workplans.

### Must fix before shipping (a client gets a false message, or a figure disagrees with what is sent)

| # | File:line | Finding | Proposed change |
|---|---|---|---|
| M1 | `lib/email/templates/insight-actions.ts:188-194` with `lib/email/templates/translations.ts:2484-2488` (`dueOn`), reached from `PaymentReminderService.sendEmailReminder` (`:1253`) | The pre-due note (day -3) and the due-day note both render `dueOn`, which is past tense in every language: "It was due on 12 December." / "Vencía el…" / "מועד התשלום שלה היה…". Three days before the date, that tells the client they are already late. The opening also says "still showing as unpaid". The bug is older than this change, but the day -3 note is now the only pre-due message, so every invoice gets it. An owner's ad-hoc reminder on a not-yet-due invoice gets it too. | Pass a signed day count on the business calendar into the template (`overdueCalendarDays(dueRaw, businessToday)`, already computed in `dispatchReminderRow` at `:1083`). Branch the timing line on it. **Before the due date:** en "It is due on {date}." / he "מועד התשלום הוא {date}." / es "Vence el {date}." **On the due date:** en "It is due today, {date}." / he "מועד התשלום הוא היום, {date}." / es "Vence hoy, {date}." **Before the due date, friendly opening:** en "A friendly note that invoice {n} for {money} is coming up for payment." / he "תזכורת ידידותית: חשבונית {n} על סך {money} מגיעה בקרוב למועד התשלום." / es "Un recordatorio amistoso: la factura {n} de {money} vence pronto." **Before the due date, firm opening:** en "Invoice {n} for {money} is due soon." / he "חשבונית {n} על סך {money} מגיעה בקרוב למועד התשלום." / es "La factura {n} de {money} vence pronto." Keep `dueOnOverdue` for days > 0. Do NOT pass the business timezone into `formatEmailDate` for the due date: `new Date('YYYY-MM-DD')` is UTC midnight, and only the current UTC default prints the right day. Add a template test for -3, 0 and +3 in all three languages. |
| M2 | `lib/email/templates/meeting-reminder.ts:26-56` (`proximity`), subject at `:193` | "Later today" is chosen by `hours <= 24`, not by the calendar. With the default lead time (`meeting_reminder_hours_before` = 24) the row drains at or just after 24 hours before the meeting, so a meeting at 10:00 tomorrow is announced as "later today" / "hoy más tarde" / "היום", in the subject and the body. This change now sends reminders for every package session and make-up as well. | Compare calendar dates in `timezone`. Same date: "in about N hours" up to 12 hours, otherwise "later today". Next date: "tomorrow". Otherwise "in N days" (count calendar days, not hours / 24). Strings are unchanged. Add a test at -23h for a 10:00 meeting, expecting "tomorrow". |
| M3 | `lib/services/LeadResponseDispatchService.ts:1091` (`chaseIntake`, `reminder: true`) with `lib/email/templates/translations.ts:302-311` | The intake chase goes out 24 hours after `intake_outstanding` opens, and that gap opens up to 7 days before the meeting. Its subject and greeting always say "Tomorrow: your form…" / "Your appointment is tomorrow". That is false for any meeting 2 to 7 days away, and this change widens the chase to package containers and make-ups. The day-before reminder (`IntakeReminderService`, window 2 to 24 hours ahead) says the same for a meeting later today. Both Hebrew greetings carry an em dash and a plural "שלכם". | Pass the slot's day relative to the business's today (today, tomorrow, later) into `generateIntakeRequestEmail`. **Tomorrow:** subject unchanged; greeting en "Your appointment is tomorrow. One thing left" / he "הפגישה מחר. נשאר עוד דבר אחד" / es "Tu cita es mañana: falta una cosa". **Today:** subject en "Today: your form for {service}" / he "היום: הטופס ל{service}" / es "Hoy: tu formulario para {service}"; greeting en "Your appointment is today. One thing left" / he "הפגישה היום. נשאר עוד דבר אחד" / es "Tu cita es hoy: falta una cosa". **Later:** subject en "Before {date}: your form for {service}" / he "לפני {date}: הטופס ל{service}" / es "Antes del {date}: tu formulario para {service}"; greeting en "Your appointment is on {date}. One thing left" / he "הפגישה ב-{date}. נשאר עוד דבר אחד" / es "Tu cita es el {date}: falta una cosa". |
| M4 | `lib/services/BookingEmailService.ts:138-151` (`manageUrlFor`, used at `:2777`) and `:3111` (intake `rescheduleUrl`) | The reminder's "Change the time" button, and the intake email's reschedule button, link to `/book/manage/<token>/reschedule`. That page redirects to `?task=reschedule` and drops any query string. With no meeting named, the reschedule route falls to `currentHourOf` (the newest non-moved occurrence). So the session 2 reminder opens the panel on the package's LAST session, or on a generic failure for a container (see the comment at `:2172-2179`). The button is also gated by `canStillChange`, which is measured against session 2's hour, not the hour the panel will move. Before this change no reminder went out for package sessions, so this path is new. | When the caller names a meeting, build `${appUrl()}/book/manage/${token}?task=reschedule&session=${encodeURIComponent(meetingId)}`, the shape the confirmation email already uses at `:2180-2184`. Add `meetingId` to `sendIntakeFormRequest`'s `slot` (both callers have it) and use the same URL for its reschedule button. Plain path when there is no meeting. Add a guard test. |
| M5 | `lib/business-os/gaps/definitions.ts:1367` (`agentNextChase`) | The Needs-you row says "Your agent is chasing this for you. The next reminder goes on {day}." It computes that day as `last send of ANY reminder + 7 days`. After the cadence change the agent waits 7 days only after its OWN statement (`agentsOwnStatements`), and 3 calendar days after anyone else's send (the gate). So after the chaser's day-7 note the card says day 14, and the client is written to on day 10. | `at = max(nextRunMs, lastAgentStatement + 7d, 08:00 business time on (lastAnyInvoiceEmailToClient + CLIENT_INVOICE_EMAIL_SPACING_DAYS), nowMs)`. The `sentRows` read at `:1085` already selects `metadata`, so split it with `isAgentStatement` (`jobs/agentStatements.ts:48`) and use `AGENT_STATEMENT_CADENCE_DAYS`. Add a test: chaser sent on day 7, card shows day 10. |

### Should fix (consistency; errs late or affects the owner only, or a narrow edge)

| # | File:line | Finding | Proposed change |
|---|---|---|---|
| S1 | `lib/services/PaymentReminderService.ts:1253`; `lib/services/InsightActionDispatchService.ts:762`, `:867` | The days-late figure in the email, the subject's overdue/due split, `urgent`, and the gate's `ageDays` at `InsightActionDispatchService.ts:924` all use `floor((now - UTC midnight of due) / 24h)`. The decision to send uses the business calendar. Israel between 00:00 and 02:00/03:00, or any zone UTC+9 and beyond at 08:00: a day-3 milestone email says "2 days ago". An agent run in that window places a day-8 invoice on day 7, and the gate refuses it until the next run. | Use `overdueCalendarDays(dueKey, businessToday)` at all three sites (`businessToday` is already in scope in both functions), floored at 0 for display. |
| S2 | `lib/repositories/PaymentRepository.ts:1726` (`markAllOverdueInvoices`, hourly cron) and `:1647` | The invoice is stamped `status = 'overdue'` from the UTC date. The client sees that status: `app/invoice/[id]/page.tsx:222`, and the portal's "overdue" chip from `app/api/book/manage/[token]/route.ts:1201`. For a business west of UTC it flips during the afternoon of the due day, which breaks "never early" on a client surface. East of UTC it errs late, which is fine. | Cross-tenant sweep: `.lt('due_date', utcToday - 1 day)` (never early anywhere, at most one day late east of UTC). Or stamp per business with `businessDateKey`. Per-user `markOverdueInvoices`: the business date. |
| S3 | `lib/business-os/translations/en.ts:246`, `he.ts:3548`, `es.ts:241` (`automation.chase_invoices_hint`) | "A client never gets two emails about invoices within three days of each other" is not true as written. Owner presses are never spaced (D12), invoice delivery emails are not spaced, and an invoice with no `contact_id` is not spaced (R5). | Scope it to the automatic reminders, keeping the guard's regex (`reminderScheduleIsOneSchedule.guard.test.ts:304-306`) green. en "The automatic reminders never send a client two emails about invoices within three days of each other, and all of them stop the moment it is paid." / he "התזכורות האוטומטיות לא שולחות ללקוח שתי הודעות על חשבוניות בהפרש של פחות משלושה ימים, והכול נפסק ברגע שהחשבונית משולמת." / es "Los recordatorios automáticos nunca envían a un cliente dos correos sobre facturas con menos de tres días de diferencia, y todos se detienen en cuanto se paga." |
| S4 | `lib/business-os/gaps/definitions.ts:1454-1466` (`nextReminderAt`, chaser branch) | "The next reminder goes on {day}" comes from `nextChaseMilestone`, which knows the per-invoice 40-hour floor but not the per-client 3-day gate. With two invoices for one client, the card names day 3 and the email goes on day 5. If the deferred note is a due-soon or due-day note, it is dropped and never sent, so the card names a send that will not happen. | Fold the client's last invoice email into the projection, as in M5. If a projected pre-due or due-day note would be pushed past its own day, show the next overdue milestone instead. |
| S5 | `lib/payments/reminderSchedule.ts` R3 rule, with two invoices due the same day for one client | Worked through: invoice A and invoice B, same contact, same due date. B's day -3 and due-day notes are always dropped. B's first message is "Overdue" on day 5 or 6, and each email names one invoice. This is the R3 drop, but in its commonest form (a package billed in two invoices, or a plan whose periods bunch together). | Owner decision at diff review, alongside R3. Either accept and say so, or have the chaser name every invoice due that day for the client in one email (the statement template exists). |
| S6 | `lib/email/templates/meeting-reminder.ts:117`, `:193`, `:296`; `translations.ts:307-311` | Em dashes in client copy, against the owner's standing rule: the reminder footnote, both subjects, and the intake greetings. | Footnote: en "If something has come up, you can move it using the link above. No need to write." Subject: `${serviceName} ${near}: ${when}`; owner's: `${clientName}: ${serviceName} ${near}`. Intake greetings: see M3. |

### Follow-up (tracked; not blocking)

| # | File:line | Item |
|---|---|---|
| F1 | `BookingEmailService.ts:2690` | The reminder formats the hour in `booking.timezone`. `scheduling_meetings.timezone` exists (migration 20261073), so use `meeting.timezone ?? booking.timezone`. |
| F2 | `CashRevenueAtRiskDetector.ts:250`, `CashBookingUnpaidDetector.ts:210`, `:252` | Both detectors take today as the UTC date. The gate protects the client, but the offer can disagree with the Needs-you gap by a day. Use the business date. |
| F3 | `definitions.ts:125` (`invoiceAgeDays`) | Instant-based age, while "late" (`:931`) is now the business date. Use `overdueCalendarDays` with the same `todayKey`. |
| F4 | `chaserCanStillReach` callers (gap, detectors) | A day-7 row deferred by the spacing to day 9 or 10 is still pending while these say "past the chaser". The insight copy "The reminders on days 3 and 7 have already gone out" can be early by up to 3 days. Low impact. |
| F5 | `LeadResponseDispatchService.ts:316-332` | Quote validity and the last-call day are read as UTC midnight bounds. Not touched by this change; move them to the business date when that file is next opened. |
| F6 | `chaseOverdueInvoices.steps.json` description, last sentence | Still says the cooldown "also sees the milestone chaser's own sends". It no longer does. Comment only, not live. |
| F7 | `lib/business-os/learning-loop/doubleContact.ts:117` | The key is per (job, entity). `booking_reminder` now claims `meeting:<id>`, so a legacy booking-keyed reminder plus a meeting-keyed reminder for the same hour (the transition) is not counted as a double. Transition-only; note it in the measure's caveats. |
| F8 | `translations.ts:2482` (`askFirm` he "אם תוכל"), `:293` (intake subject he "אנא השלם") | Masculine client copy. en/es are fine. he: "ואשמח להסדרה שלה" and "נא להשלים את טופס הקבלה". |
| F9 | `en.ts:248` `automation.chase_intake_hint` | Typo "an client form" (en). |
| F10 | `BriefingFactsService.summariseAppointments` | Reads `start_time` off booking rows. Confirm where its rows come from. Not part of this diff. |

### Checked and intact

- No template names a reminder count, a "final" or "last" notice, a next step, or a day number. Overdue copy is keyed only on `daysOverdue > 0`, so moving from 1/3/7 to 3/7 changes no wording. The statement template has no count either.
- Owner copy that states the schedule (the 4 `scheduling.modal.money.*` keys, `insight.cash_ar_overdue.description`) says 3 and 7 in en/he/es and is guarded. The marketing site states no chase schedule; its two matches are example prompts.
- Due dates written at quote acceptance, stage billing, booking invoices (`BookingLifecycleService` uses `businessDateKey`) and the dialog all use the business calendar. Plan period dates (`bindPlanSubscription.ts:493`, `PaymentPlanRepository.ts:526`) still use `toISOString`. Not touched by this change; flagged with F2.
- `findRowFor` / `hasRowForAny` (tri-state): every caller has been updated (`LeadResponseDispatchService.ts:621`, `:690`, `:1314`; `InsightActionDispatchService.ts:1284`). `setMeetingOutcome` has two callers: the dispatcher (system) and the owner outcome route. The QA High bug on its `.or` + `.select` stands separately. `DEFAULT_OVERDUE_DAYS` and `AGENT_TAIL_STARTS_AFTER_DAYS` are consumed only through `overdueMilestones` / `senderOrder`. Every `invoice_chase` gate caller handles `defer`. The admin queue view maps kinds only, not entity ids or skip reasons, so meeting-keyed rows and the new reasons display without a change.
- Stats and the no-show detector already read meetings (`appointmentFacts`).

### Impact audit fixes (Dev, 2026-12-09)

Written, not run (owner rule). Invoice Developer's files untouched; in `translations.ts` only the `intake` keys changed.

| # | Fix | Where | Test |
|---|---|---|---|
| M5 ✅ | = invoice_unpaid Bug 2 above (`isAgentStatement`, `AGENT_STATEMENT_CADENCE_DAYS`, gate spacing helper) | `definitions.ts` agent next-chase block | `invoiceUnpaidChaserBeforeAgent.test.ts` |
| S4 ✅ | Chaser's next date folds in the client's 3-day spacing | `definitions.ts` `nextReminderAt` (`pushedTo`) | same file |
| M2 ✅ | `proximity` decides by calendar date in the appointment's timezone: same day "in about N hours" up to 12h else "later today"; next day "tomorrow"; else "in N days" by calendar days. Strings unchanged | `lib/email/templates/meeting-reminder.ts:28`, `:72` | `meeting-reminder.test.ts` "how near, by the calendar" (10:00 tomorrow at -23h says tomorrow; 3 days; later today; in about 3 hours) |
| M3 ✅ | Intake reminder subject and greeting follow the meeting's day on the business calendar (today / tomorrow / the date), audit copy in en/he/es, no em dash, gender-neutral Hebrew. `reminderWhen` computed in `sendIntakeFormRequest` with `calendarDaysOnBusinessClock`; reaches both senders (`chaseIntake`, `IntakeReminderService`) | `translations.ts:313-336` (intake keys only); `intake-request.ts:46`, `:88`; `BookingEmailService.ts:136`, `:3189` | `intake-request.reminderDay.test.ts`; `sendMeetingReminder.test.ts` day-count cases |
| M4 ✅ | Reschedule links carry the session: `rescheduleLink(token, meetingId)` gives `?task=reschedule&session=<id>` when a meeting is named, the plain path otherwise; used by the reminder's `manageUrlFor` and the intake email; `sendIntakeFormRequest`'s `slot` now carries `meetingId` from both callers | `BookingEmailService.ts:149`, `:178`, `:2813`, `:3147`; `LeadResponseDispatchService.ts:1087`; `IntakeReminderService.ts` `judgeByMeetings` | `sendMeetingReminder.test.ts` "a reminder about one session"; `intakeReminderReadsTheMeeting.test.ts` (slot carries the meeting id) |
| S6 ✅ | Em dashes removed: client footnote (both copies), both subjects (`${serviceName} ${near}: ${when}`, `${clientName}: ${serviceName} ${near}`), owner "Nothing outstanding: all set.", intake greetings | `meeting-reminder.ts:215`, `:318`; `translations.ts` intake keys | subject check in `meeting-reminder.test.ts`; intake test |
| F1 ✅ | Reminder hour formatted in `meeting.timezone ?? booking.timezone`; `MeetingFact` now carries `timezone` | `BookingEmailService.ts:2724`; `meetingFacts.ts`; `LeadResponseDispatchService.ts:807` | n/a |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | Created | Shared meeting rule; six gaps; per-meeting queue for reminders and auto-complete; intake senders; advisor safety net; invoice_unpaid business date |
| 2026-12-09 | SA code review | Fix required: B1 card buttons on per-meeting rows, B2 system-held sessions uncorrectable, S1 to S3 send-safety; rulings on four open items; test gaps |
| 2026-12-09 | SA fixes round 2 | B1 card buttons gated on `answersThroughBooking`; B2 a person may answer over the clock; S1 to S5; nits; invoice business date and agent statement window; chase-schedule comments |
| 2026-12-09 | SA re-review round 2 | Approved for QA with conditions: C1 dispatcher due moment from the meeting, C2 live PostgREST `.or` check and drawer reachability, C3 ship with the invoice-reminder change |
| 2026-12-09 | SA round 2 condition C1 | Hand-over due moment from `whenDue`, not the row's retry time |
| 2026-12-09 | Agent cadence | Weekly window counts only the agent's own statements; cross-sender spacing left to the gate |
| 2026-12-09 | QA full run | FAIL: High bug in `setMeetingOutcome` (`.or` + `.select` on an UPDATE, PostgREST 42703); Medium copy-guard helper too loose; stale umbrella guard updated by QA; dispatch-service parse error fixed mid-run by the coordinator; typecheck clean for scope production files |
| 2026-12-09 | invoice_unpaid Bug 1 | Agent only after the chaser's last overdue day; shared rule in `jobs/agentStatements.ts`; Bug 2 on hold |
| 2026-12-09 | SA impact audit: wording and dates | Must fix M1 to M5 (past-tense due line on pre-due notes, "later today" for tomorrow's meeting, intake "tomorrow" for meetings 2 to 7 days away, reschedule link without the session, agent next-reminder date), should fix S1 to S6, follow-ups F1 to F10 |
| 2026-12-09 | invoice_unpaid Bug 2 | Agent date from its own cadence and the client spacing; chaser date respects the spacing |
| 2026-12-09 | Impact audit fixes | M2 to M5, S4, S6, F1 |
