# Workplan: A single booking's make-up never reads as "session 1"

> **Last Updated**: 2026-12-13

**Developer:** Dev
**ClickUp:** 1gaepaw15h5 (follow-up of 1gaepaw0wjg)
**Branch:** `main` (working folder, per the owner's instruction for this task; not committed)
**Status:** Code Complete

## Overview

`bookMakeUpSession` numbers every make-up, including one on an ordinary one-meeting booking (the number is load-bearing and stays). The owner's drawer already asks the shared predicate `isPackageBooking` (`lib/business-os/bookingStatus.ts`) instead of "has a numbered meeting". Three client-facing surfaces still asked the number, so a single booking's make-up showed as "Session 1" / "Session 2". This plan points each of them at the same predicate. No new rule is written; no money or payment logic changes.

## Analysis

| Surface | Where "is this a package" was decided | Fix |
|---|---|---|
| Client emails (confirmation, reschedule, cancel, no-show, receipt) | `packageSessionLines` returned a line per numbered meeting | Read `replaces_meeting_id`; return `[]` (the ordinary-booking answer) when `isPackageBooking` says single |
| Reschedule email date | `sendRescheduledEmail` named `booking.start_time` (the missed hour) even when the caller passed the new session hour | Prefer `options.sessionStart` / `sessionEnd` when given |
| Client portal (`/book/manage/[token]`) | `packageMeetings` listed make-ups under "The sessions in your booking" with "1 ·" | Rows carry `singleBooking` (from `isPackageBooking` per booking); the page titles the list "Your meeting" and drops the number. Rows stay listed so the client keeps the per-meeting reschedule |
| Needs-you "Session n" | `isSeries` in `lib/scheduling/meetingFacts.ts`: more than one distinct session number | Also require `isPackageBooking` over the same rows (`replaces_meeting_id` added to `MEETING_FACT_COLUMNS`) |

Fail-safe: a row whose `replaces_meeting_id` was not read counts as sold, so every reader keeps its old behaviour if the column is missing.

## Tests (written first; CI runs them)

| File | Asserts |
|---|---|
| `lib/scheduling/__tests__/aSingleBookingsMakeUpIsNotASession.test.ts` | `isSeries` is false for a single booking with two make-ups in a row; true for a sold package, for a package with a made-up session, and when `replacesMeetingId` is unknown; `toMeetingFact` carries `replaces_meeting_id`; the column is in `MEETING_FACT_COLUMNS` |
| `lib/scheduling/__tests__/aSingleBookingsMakeUpHasNoSessionLines.test.ts` | `packageSessionLines` returns `[]` for a single booking whose numbered rows are all make-ups, and still returns numbered lines for a sold package (supabase mocked) |
| `app/api/book/manage/[token]/__tests__/packageMeetings.test.ts` (new suite, appended) | a single booking's make-ups are listed with `singleBooking: true` and keep their reschedule offer; package sessions carry `singleBooking: false` |
| `app/book/manage/[token]/__tests__/aSingleMakeUpReadsAsYourMeeting.guard.test.ts` | source guard: the page drops the number and uses `manage.single_meeting_title` for `singleBooking` rows; the key exists in en, es, he without an em dash; `sendRescheduledEmail` prefers `sessionStart`; `packageSessionLines` asks `isPackageBooking` |

## Task List

- ✅ Write the tests above
- ✅ `meetingFacts.ts`: `replacesMeetingId` on the fact, column in the select, `isSeries` asks `isPackageBooking`
- ✅ `packageSessionLines.ts`: select `replaces_meeting_id`, return `[]` for a single booking
- ✅ `BookingEmailService.sendRescheduledEmail`: prefer the passed session hour
- ✅ Manage route + `types/portal.ts`: `singleBooking` per row
- ✅ Manage page: title and row label for `singleBooking`; copy in en, es, he
- ✅ SA: cancellation and missed-meeting emails also use the passed hour first; stale "ignored when the booking has a time" notes updated (email options, outcome route); guard test extended

## Not in scope (follow-ups, deferred by SA)

| # | Follow-up | Why deferred |
|---|---|---|
| a | The manage page's top card shows the booking's own `start_time` (the missed hour) above the list | Changing it touches `canModify` / `hoursUntilBooking`, computed from that clock |
| c | The portal's make-up button reads "Book a replacement session" (`makeUpTitle`) on a single booking too | Wording only; separate copy pass |
| d | The bill-a-held-session card (`stage_awaiting_completion`, `gaps/definitions.ts`) shows the raw `session_number` without `isSeries` | Fires only on per-session payment stages; money surface, no-money-changes rule |
| low | `bookings/[id]/resend` passes no new hour, so a resent notice names the booking's own clock | Low traffic; needs the current attempt resolved at that route |

## SA Review Notes

Approved with changes: same hour-first rule for the cancellation and missed-meeting emails, stale comments corrected, follow-ups recorded above. All applied.

## QA Testing Report

## Commit Info

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-13 | Created | Plan, tests and fix for ClickUp 1gaepaw15h5 |
| 2026-12-13 | SA changes | Cancellation and missed-meeting emails use the passed hour first; comments; deferred follow-ups recorded |
