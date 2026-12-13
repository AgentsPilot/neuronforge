# Workplan: A single booking with a make-up is not a package

**Developer:** Dev
**Requirement:** ClickUp 1gaepaw0wjg follow-up (owner report: booking 122bde3a shown as a multi-session package)
**Branch:** `fix/chat-coverage-batch`
**Date:** 2026-12-11
**Status:** Code Complete (tests written, not run, per standing instruction)

## Analysis Summary

A plain one-meeting booking (122bde3a, "Clean4U office based card pay", direct sale) had its
Nov 26 meeting marked no-show; the client picked a make-up (Nov 30) through the owner's
"Offer a new time"; the owner then moved the make-up to Dec 10.

`bookMakeUpSession` (`lib/scheduling/makeUpSession.ts`) stamps every make-up with
`nextSessionNumber(siblings)`, so on a single booking the make-up becomes "session 1".
Every reader that asks "does this booking have numbered meetings?" then answers "package":

| Reader | What the owner saw |
|---|---|
| `sessionCardsFromMeetings` (drawer) | A "The meetings" package step, "Add another meeting", Dec 10 listed twice |
| `sessionNextStep` (drawer header) | "Needs an outcome / The meeting has passed" about Nov 26 (booking `start_time`) |
| `POST /api/scheduling/bookings/[id]/meetings` | Would accept an added session (`asMeetings` true from the make-up rows) |
| `GET  /api/scheduling/bookings/[id]/meetings` | Would offer a package-style replacement on the no-show dialog |

Live (coordinator, read-only): 8 packages with make-ups, 2 packages without, 1 legacy container
(child bookings + proposal), 2 single bookings with numbered make-ups (incl. 122bde3a).

## Implementation Approach

**One predicate**, `isPackageBooking` in `lib/business-os/bookingStatus.ts` (dependency-free, already
imported by the drawer and the repository, so server and client share one copy):

> A booking is a package when it has a SOLD session (`session_number` not null AND
> `replaces_meeting_id` null), OR a proposal with `package_booking_id` = this booking, OR legacy
> child bookings (`parent_booking_id` = this booking). A make-up never makes a booking a package.

Fail-safe toward the old behaviour: a row whose `replaces_meeting_id` was not selected
(`undefined`) counts as sold, so a caller that forgot the column keeps treating packages as packages.

Every new branch is guarded by `!isPackageBooking(...)`; for any booking the predicate calls a
package the code path is unchanged.

### Phase / decision notes

- **Item 5 (the mirror).** The NULL written onto 122bde3a on Dec 9 came from
  `moveMeeting` → `mirrorSessionOutcome`. That function reads only numbered rows; on this booking
  that is the make-up chain, whose current attempt (Dec 10) was open, so it wrote NULL. For a single
  booking that IS the right mirror ("the current attempt's status"): the `meeting_upcoming` reminder
  and `meeting_unmarked` chase both require the booking's own `meeting_status` to be NULL
  (`gaps/definitions.ts` ~1649/1688/3271/3330), so keeping `no_show` there would silence the Dec 10
  reminder and the "did it happen?" question. The no-show stays recorded on meeting df2fd540, which
  is where its fee hangs. No code change; a comment records this. What was wrong was the header
  reading the booking's clock, fixed in item 4.
- **Item 6 (keep stamping `session_number`).** Left as is. `answersThroughBooking` relies on
  `sessionNumber !== null` to keep booking-level complete/no-show from `move_meeting`-ing Dec 10
  back to Nov 26; `mirrorSessionOutcome` only sees numbered rows; `move_meeting` copies the number;
  the client portal and meeting-reschedule routes key the current attempt by
  `booking#session_number`. Removing the number would break each of those. Classification is fixed
  in the readers instead.

### Follow-up (owner decision): the booking follows its make-up

`bookMakeUpSession` never re-derived the booking, so a single booking kept `no_show` after the
client picked a make-up, and the reminder and the "did it happen?" chase skipped it. Now
`bookMakeUpSession` calls `schedulingBookingRepository.mirrorAfterMakeUp`, which asks
`isPackageBooking` (meetings, proposal, children) and runs the existing `mirrorSessionOutcome`
for a single booking only. Packages: the make-up path never re-derived the container before, and
still does not (no write). A failed classification read writes nothing.

Reminders: the make-up is queued under its own key `meeting:<makeUpId>` (`meetingGateKey`); the
missed meeting's key is different and it is answered, so it never re-sends. A legacy booking-keyed
`meeting_reminder` row SENT for the original hour falls outside the make-up's window and does not
block it; one still PENDING covers it (its dispatcher resolves the live meeting), so nothing is
sent twice (`legacyReminderCoversMeeting`).

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bookingStatus.ts` | modify | Add `isSoldSession`, `isPackageBooking`, `currentAttemptOf` |
| `components/crm/contact-drawer/CRMContactDrawerV2.tsx` | modify | `sessionCardsFromMeetings` returns [] for a single booking |
| `components/crm/contact-drawer/sessionNextStep.ts` | modify | Header reads the current attempt for a single booking with a make-up |
| `app/api/scheduling/bookings/[id]/meetings/route.ts` | modify | POST refuses `not_a_package`; GET offers nothing, for a single booking |
| `lib/repositories/SchedulingRepository.ts` | modify (comment only) | Record why the mirror's NULL is right for a single booking |
| `lib/business-os/__tests__/isPackageBooking.test.ts` | create | Predicate, one case per live shape |
| `components/crm/contact-drawer/__tests__/aMakeUpDoesNotMakeAPackage.test.ts` | create | Header behaviour + source guards for drawer and route |

## Task List

- ✅ Step 1: Predicate + current-attempt helper in `bookingStatus.ts`
- ✅ Step 2: Drawer fold guard
- ✅ Step 3: Header (`sessionNextStep`) reads the current attempt
- ✅ Step 4: Route POST + GET guards
- ✅ Step 5: Mirror comment
- ✅ Step 6: Jest tests (not run)

## Readers of `session_number` checked

| Reader | Mis-classifies? | Action |
|---|---|---|
| drawer `sessionCardsFromMeetings` / `foldPackageMeetings` | yes | fixed |
| drawer header `sessionNextStep` | yes (booking clock) | fixed |
| meetings route POST / GET | yes | fixed |
| `meetingFacts.isSeries` (Needs-you "Session n") | only with 2+ make-up chains | left, noted |
| `meetingFacts.answersThroughBooking` | correct as is (needs the number) | none |
| `SchedulingRepository.mirrorSessionOutcome` | correct for single bookings | comment |
| `packageSessionLines` (client emails) | lists the make-up as "session 1" | left, client-facing, noted |
| `book/manage/[token]` `packageMeetings` (client portal) | lists the make-up as a session | left, client-facing, noted |
| `confirmPackageOnPayment` | reached only via a package proposal | none |
| `sessionStages.nextStageLabel`, `reconcileSessionStages`, `replacementCharge` | stages need a proposal; a single booking has none | none |
| gaps `bill_stage` (definitions ~2963) | stage-driven, packages only | none |
| `makeUpSession.stageForSession` | needs a proposal; returns false on single | none |

## SA Review Notes

## SA Code Review

**Code Review by SA — 2026-12-11**
**Status:** Approved with one condition (item 1). Covers fix 3 (not a package) and fix 4 (the booking follows its make-up).

### Multi-session packages: path by path

| Package shape | Drawer fold | Header | GET / POST meetings | `mirrorAfterMakeUp` | Unchanged? |
|---|---|---|---|---|---|
| New-shape sessions | sold sessions exist, so package | `meetings` non-empty, early return | passes predicate | classified package, no write | yes |
| Package with make-ups (8 live) | sold sessions still exist | same | same | no write | yes |
| Moved session or make-up | `move_meeting` copies `replaces_meeting_id` (20261112), so a moved sold session stays sold | same | same | no write | yes |
| Proposal-only | `soldByProposal` | same | `soldByProposal` | `proposals` read, no write | yes |
| Legacy child container (1 live) | `foldPackageMeetings` first | `parent_booking_id`, early return | POST refuses on `parent_booking_id` as before | **see item 1** | container yes, child no |

### Code Review Comments
1. `lib/repositories/SchedulingRepository.ts:2025-2066` — `mirrorAfterMakeUp` classifies by meetings, proposals and child bookings of the booking it was given, but never asks whether that booking is **itself** a legacy child (`parent_booking_id` set). The client portal resolves `currentHourOf(bookingId)` for any token booking, so a client making up a no-show on a legacy package child would now get the child's `meeting_status` rewritten (no proposal points at the child, it has no children, its make-up is not sold, so it reads as single). That is a package path changing, against the owner's hard constraint. Fix: read the booking's `parent_booking_id` in the same `Promise.all` (`scheduling_bookings.select('parent_booking_id').eq('id', bookingId).eq('user_id', userId).maybeSingle()`), and return `{ mirrored: false }` when it is set or when the read errors. Add one case to `SchedulingRepository.mirrorAfterMakeUp.test.ts`. — Priority: Medium (condition)
2. `app/api/scheduling/bookings/[id]/meetings/route.ts:629` — `hasChildBookings: Boolean(siblings?.length)` is always false inside `asMeetings &&` (which requires no siblings). Harmless, reads as if it mattered. Drop it or add a comment. — Priority: Low
3. Client-facing readers left as is (`packageSessionLines` in client emails, client portal `packageMeetings`, `meetingFacts.isSeries`) still show a single booking's make-up as "session 1". Correctly scoped out and noted; raise a ClickUp follow-up so it is not lost. — Priority: Low
4. `lib/scheduling/makeUpSession.ts:218` — `mirrorAfterMakeUp` adds three reads to every package make-up that end in no write. Acceptable for a rare action; noted only. — Priority: Low

### Checked and fine
- Tenant isolation: every read and the mirror write carry `.eq('user_id', userId)`; `userId` comes from the token-resolved booking, not the caller.
- No phantom columns: `replaces_meeting_id` and `session_number` exist (20261086, 20261097); the fail-safe treats an unselected `replaces_meeting_id` as sold.
- Double-send: the make-up is gated under its own `meeting:<id>` key; the answered original never re-qualifies; `legacyReminderCoversMeeting` covers a pending booking-keyed row. `meeting_unmarked` reads meeting rows (`pastUnansweredSlots`), so clearing the booking's `no_show` does not re-ask about the missed hour.
- Cancelled jobs: `jobCalledOff` runs before the header's `meeting_status` override in `bookingNextStep`.
- Pino only, no `console.*` in touched files. No PostgREST `.or()` on a mutation.

### Optimisation Suggestions
- `currentAttemptOf` and `currentSlot` in `BookingsTab` now state the same rule twice; consider having `BookingsTab` call the shared helper in a later pass.

### Code Approved for QA: Yes, after item 1 is fixed (QA can start on everything else in parallel).

### Dev response to SA review (2026-12-11)
1. Fixed by Dev: `isPackageBooking` takes `isLegacyChild`. `mirrorAfterMakeUp` reads the booking's own `parent_booking_id` in the same `Promise.all` (user-scoped `maybeSingle`) and writes nothing when it is set or the read fails. Test cases added. Other places a child can reach: the drawer fold (it visits every card) now passes `isLegacyChild`; the meetings GET now selects the container's `parent_booking_id` and passes it; `sessionNextStep` already returned early on `parent_booking_id` (passed anyway); the POST already refused a child at the top.
2. Fixed by Dev: dropped `hasChildBookings` from the POST guard, with a comment saying why.
3. Open: ClickUp follow-up for the client-facing "session 1" readers, to be raised by TL.
4. Noted, no change.

## QA Testing Report

**QA — 2026-12-11**
**Test mode:** full + regression (packages)
**Strategy used:** A (Jest unit + source guards) and B (Jest with mocked Supabase for `mirrorAfterMakeUp`). Option D not done: this session has no browser tool.
**Focus:** api, ui
**Skipped:** manual browser check of booking 122bde3a (no browser available to QA). `npm run build` not run, by instruction.
**Input source:** TL prompt
**Covers:** fix 3 (single booking with a make-up is not a package) and fix 4 (the booking follows its make-up).

### Test Coverage
| Criterion | Tested? | Result | Notes |
|---|---|---|---|
| `isPackageBooking`: one case per live shape (sold sessions, make-ups, proposal, legacy container, legacy child, unselected column fail-safe) | ✅ | Pass | `isPackageBooking.test.ts` |
| Drawer: no "The meetings" step / "Add another meeting" for a single booking | ✅ | Pass | `aMakeUpDoesNotMakeAPackage.test.ts` (source guard) |
| Header reads the current attempt (Dec 10), not the booking clock | ✅ | Pass | `aMakeUpDoesNotMakeAPackage.test.ts` |
| Meetings route POST refuses `not_a_package`; GET offers nothing for a single booking | ✅ | Pass | source guards |
| Make-up mirrors onto a single booking; never on a package; never on a legacy child (SA item 1); failed read writes nothing | ✅ | Pass | `SchedulingRepository.mirrorAfterMakeUp.test.ts` (incl. the two child cases Dev added), `aMakeUpBecomesTheBookingsMeeting.test.ts` |
| Owner constraint: multi-session packages unchanged | ✅ | Pass | existing guards green: `packageSessionIsNotAJob`, `aMissedSessionKeepsItsPlace`, `aMakeUpTheOwnerChargedForIsNotBilledAgain`, `sessionStages`, `theMeetingStepShowsTheHourToCome`, `meetingStepNamesTheDay`, all `SchedulingRepository.*` and `lib/scheduling/__tests__` |
| Live drawer for Tal Omer, booking "Clean4U office based card pay" | ❌ | Not done | no browser |

### Issues Found

#### Bugs (must fix before commit)
None.

#### Performance Issues (should fix)
None (SA item 4, three extra reads on a package make-up, accepted).

#### Edge Cases (nice to fix)
1. Client-facing "session 1" readers (client emails, client portal, `meetingFacts.isSeries`) still list a single booking's make-up as a session. Scoped out; ClickUp follow-up still owed by TL (SA item 3).

### Test Outputs / Logs
- New tests: `isPackageBooking`, `aMakeUpDoesNotMakeAPackage`, `SchedulingRepository.mirrorAfterMakeUp`, `aMakeUpBecomesTheBookingsMeeting` all PASS (part of a 9-suite run: 149 tests passed).
- Related suites: `Test Suites: 225 passed; Tests: 3116 passed` (whole `components/crm/contact-drawer/__tests__`, `lib/scheduling/__tests__`, `SchedulingRepository.*`, gaps, sessionStages, everySenderPassesTheGate, mutationOrSelect, plugin-drift).
- Typecheck: full `tsc --noEmit` with an 8 GB heap finished (no V8 crash); **0 errors in the touched/new files**.
- `npm run lint:hooks`: clean (exit 0).

### Final Status
- [x] All tested criteria pass — ready for commit, with the manual drawer check on 122bde3a still to be done by a human
- [ ] Issues found — Dev must address before commit

## Commit Info
