# Workplan: a time of day, and the Hebrew owed-money total

**Developer:** Dev
**Branch:** `fix/chat-coverage-batch` (from `0814261a`)
**Requirement:** the two reproducible dead ends measured 2026-12-10 on account `c22f6871`, 3 runs per probe. Records: `/private/tmp/claude-501/-Users-yaelomer-Documents-neuronforge/11e70116-5f68-4158-9581-88d061475970/scratchpad/absolutes.jsonl`
**Date:** 2026-12-10
**Status:** Code Complete

---

## Analysis Summary

Both dead ends end the same way for the owner — "I didn't quite follow that", which decision 3 forbids — and they have nothing else in common.

### Dead end 1 — no legal way to say an hour

`DateExpr` is `{ $date: DateAnchor | IsoCalendarDate, offset? }`. An anchor is a **day**
(`tomorrow`, `thursday`, `start_of_month`) and `IsoCalendarDate` is `YYYY-MM-DD`. Neither
carries an hour, and `offset` has `days | weeks | months | years` only. So "at 2pm" has
nowhere legal to go: the model writes `{"$date":"2026-12-11T14:00:00"}`,
`validateDateExpr` (validatePlan.ts:1355) correctly refuses it, and three attempts later
the turn dies. 3/3 runs on `move my 10am booking tomorrow to 2pm`.

Touched: `bizql/types.ts` (the grammar), `bizql/dates.ts` (the resolver + `ANCHOR_WORDS`),
`planner/validatePlan.ts` (the fourth anchor copy), `planner/planTool.ts` (what the model
is told), `render/describePlan.ts` (render direction), `mutate/spokenDate.ts` (parse
direction). No DB, no route, no provider.

**Booking params, checked rather than assumed:** `bookings.start_time` is a writable
`datetime` field (catalog.ts:2426) and `bookings.create` / `bookings.reschedule` carry it
in `optionalFields` / `requiredFields`. Write values go `mapWritableData` →
`resolveWriteValue` → `resolveDateExpr(value, timezone)` (MutateExecutor.ts:2732), the
same resolver `where` uses. So the booking probes pass today **by luck**: the prompt tells
the planner "Do NOT add start_time — the server picks the hour", so the only passing
booking is one that names no hour. The moment an owner says "book Tal Thursday at 10" the
same gap applies, and it needs the same form — which it gets for free once `DateExpr`
carries it, because both paths share one resolver.

### Dead end 2 — the Hebrew owed-money turn

`כמה כסף חייבים לי בסך הכל?` dies 3/3 where the English twin answers. The records show
**two different** final objections, not one:

| run | final problem |
|---|---|
| 1 | `steps[0]: a money total over a set the catalog does not declare … says "חייב"` (invoices) |
| 2, 3 | `a declared grouping was bypassed. steps[1]: 'installments.status' is filtered to "pending"` |

Runs 2 and 3 are the interesting ones: the repair **did** add the second route's step (so
the frame fix from last round is working), and then wrote `status eq "pending"` on it
instead of the `{"$semantic":"unpaid"}` our own repair message quoted verbatim. That trips
`validateSemanticTermNotBypassed` (soft) **and** `validateMoneyTotalSelectsDeclaredSet`
(hard) on the same predicate — and a hard problem on the last attempt is a dead end, which
is why it is not asked instead. Attempts are spent fixing one wrong literal into another.

So this is not the frame, and not Hebrew either: it is a repair round spent on a
substitution we can compute ourselves. Our own message already states there is exactly one
legal answer — "replace the 'status' filter with `{"field":"status","op":"eq","value":
{"$semantic":"TERM"}}`" — and `anchorizeInventedDates` (dates.ts:512) is the precedent for
what to do with a repair whose answer is a fact rather than an opinion: apply it before
validation and spend the attempts on problems we cannot solve.

## Implementation Approach

### Fix 1: a `time` beside `$date`, as a wall clock

Chosen shape: `{ $date: 'tomorrow', time: '14:00' }` — an optional `HH:MM` (seconds
allowed), resolved as a wall-clock time in the business's timezone on the day the anchor
resolves to.

Rejected: `offset: { hours: 14 }`. Three reasons, in order of weight.

1. **It is the bug this module already fixed twice.** An offset is arithmetic on an
   instant. `addDays` and `startOfDayUtc` carry long comments about why a civil day is 23
   or 25 hours long across a DST transition, so "local midnight + 14h" is 13:00 or 15:00
   on exactly the days nobody tests. A wall clock asks the zone what 14:00 *is* on that
   day, which is what a person means by "2pm".
2. **The plan has to read back as what was asked.** `time: "14:00"` is checkable by a
   human at a glance; `offset: {hours: 14}` is a sum they have to redo.
3. **"Anchors exist so the model never computes a date."** Writing `14:00` from "2pm" is
   transcription; writing `{hours: 14}` from "2pm" is arithmetic on the anchor's base.

`time` is applied **after** the offset, so `{$date:'thursday', offset:{weeks:-1},
time:'10:00'}` is last Thursday at ten. On a `date`-typed column it is ignored (a date
column has no hour, and refusing would reject a filter that is right about the day).
Both directions are covered: `describePlan` renders "tomorrow at 14:00" with a new `at`
word in the existing `WORDS` table, and `parseSpokenDate` reads a clock out of a reply and
attaches it to the date it already recognised — never on its own, since a time with no day
is not a `DateExpr`.

All four copies of the vocabulary move together, and `date-anchors.test.ts` grows a
time-of-day block that drives the resolver, the validator, the tool schema, the renderer
and the parser, so the fifth place this could drift is pinned the way the fourth now is.

### Fix 2: ground a money total in the declared term before validating it

`validateMoneyTotalSelectsDeclaredSet`'s loop body becomes `bypassedMoneyTotals()`,
returning one finding per (step, field) it would object to. The validator builds the
identical message from each finding — the text is preserved verbatim — and a new exported
`groundMoneyTotalsInDeclaredTerms(plan, userMessage)` applies the repair the message
prescribes: replace the step's predicates on that field with
`{field, op:'eq', value:{$semantic:TERM}}`.

Gated exactly as the check is, so it can only ever fire where the alternative is a hard
refusal: a money aggregate (`find` untouched), the owner said a cue for the term, the
selected set is readable and differs from the term's, and the owner named none of the
selected values. One extra condition the check does not need: every matching predicate
must sit at the **top level** of `where`. A predicate under `and`/`or`/`not` is left to the
repair round, because substituting inside a negation would change what the plan means.

Called from `Planner.ts` immediately after `anchorizeInventedDates`, inside the attempt
loop — so it grounds the first attempt *and* whatever a repair comes back with, which is
the run-2/3 failure. Logged like its neighbour.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bizql/types.ts` | modify | `DateExpr.time`, `isTimeOfDay`, why a wall clock |
| `lib/business-os/bizql/dates.ts` | modify | `wallClockUtc`, apply `time` in `finishDate` |
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | accept/refuse `time`; point a stray ISO datetime at it; extract `bypassedMoneyTotals`; add `groundMoneyTotalsInDeclaredTerms` |
| `lib/business-os/bizql/planner/planTool.ts` | modify | advertise the form (value + booking `data`) |
| `lib/business-os/bizql/render/describePlan.ts` | modify | render "tomorrow at 14:00" |
| `lib/business-os/bizql/mutate/spokenDate.ts` | modify | parse a clock out of a reply |
| `lib/business-os/bizql/planner/Planner.ts` | modify | call the grounding pass |
| `lib/business-os/bizql/__tests__/date-anchors.test.ts` | modify | time-of-day block, all five seams |
| `lib/business-os/bizql/__tests__/money-total-grounded-in-the-term.test.ts` | create | the substitution, and everything it must leave alone |
| `tests/business-os-chat/scenarios.json` | modify | three probes: reschedule at an hour, booking at an hour, Hebrew owed-total |

## Task List

- [x] 1. `DateExpr.time` + `isTimeOfDay` in types.ts ✅
- [x] 2. Resolver: `wallClockUtc`, `finishDate` applies the time, both return paths pass it ✅
- [x] 3. Validator: accept a well-formed `time`, refuse a malformed one, aim a stray ISO datetime at the new form ✅
- [x] 4. Tool schema: the form, in the value description and the booking `data` description ✅
- [x] 5. Render + parse: `at` word in describePlan, clock time in parseSpokenDate ✅
- [x] 6. `bypassedMoneyTotals` extraction (message verbatim) + `groundMoneyTotalsInDeclaredTerms` ✅
- [x] 7. Planner calls the grounding pass beside `anchorizeInventedDates` ✅
- [x] 8. Jest: time-of-day block; grounding test file ✅
- [x] 9. Golden-set probes (plan assertions only, no write executed) ✅
- [x] 10. Run `npx jest lib/business-os/bizql lib/business-os/llm lib/business-os/catalog app/api/business-os/chat-v4 lib/payments` in full ✅ 178 suites, 3,423 passed, 34 skipped, 23 snapshots
- [x] 11. Measure: offline replay of the recorded failing shapes; live plan-only probes for both fixes ✅ see below
- [x] 12. Commit on `fix/chat-coverage-batch`; clear the Jest cache ✅

## What the fixes were measured to do

13 planner turns, all plan-only — nothing executed, nothing written. Cache
skipped (`skipCache: true`), because a tool-schema change invalidates it and a
warm hit would be measuring the old grammar. Harnesses:
`/private/tmp/claude-501/-Users-yaelomer-Documents-neuronforge/11e70116-5f68-4158-9581-88d061475970/scratchpad/after-two-deadends.ts`
and `/private/tmp/claude-501/-Users-yaelomer-Documents-neuronforge/11e70116-5f68-4158-9581-88d061475970/scratchpad/book-hour.ts`.

| probe | before | after |
|---|---|---|
| `move my 10am booking tomorrow to 2pm` | dead end 3/3 | planned 3/3, **no repair round at all**, both hours carried as `{"$date":"2026-12-11","time":"10:00"}` / `"14:00"` |
| `כמה כסף חייבים לי בסך הכל?` | dead end 3/3 | planned 3/3, both declared routes, the term on both |
| `how much am I owed in total?` | correct | still correct (1 run) |
| `book … on Thursday at 10am` | planned, **hour silently dropped** 2/2 | planned 3/3 with the hour (en ×2, he ×1) |
| `book … next week` (control) | — | still omits `start_time`, so the diary search is intact |

Two things found while measuring, both fixed here:

1. **The booking probes were not passing by luck — they were passing while
   dropping the hour.** `Do NOT add start_time … Only pass one if the user named
   a time` put the prohibition first, and the qualifier after it was read as a
   footnote: the hour the owner said vanished and the handler would have picked
   another and emailed the client. Reordered so the condition leads. 3/3 after.
2. **`liftNestedReferences` moved `$find` values only.** The first booking run
   folded `start_time` inside the `contact_id` brace — the same slip the function
   exists for, with a date in it instead of a reference — so `data.start_time`
   did not exist and the hour was lost silently. `{$date}` now lifts too, into an
   empty slot only. Pinned in `plan-shape.test.ts` from the measured shape.

## Open, and deliberately not changed

- The planner writes `{"$date":"2026-12-11","time":"10:00"}` rather than
  `{"$date":"tomorrow","time":"10:00"}`. `anchorizeInventedDates` would normally
  restore the anchor, and its gate is "no digit in the message" — an hour is
  digits, so it stays out. **No stale-plan exposure:** `PlanCache.store` refuses
  any plan that pins a calendar day, and writes are never cached either way. A
  narrower gate (digits that belong to a time already captured in `time`) is a
  change to a tuned rule and belongs in its own cycle.
- **A hard check for a dropped hour** — the owner named a clock time and the
  write carries no value with one — would be stronger than a prompt reorder. It
  is new validator and ask-class surface, so it is named here for SA rather than
  added unilaterally. The prompt evidence is 3 runs, which is thin.
- The eval harness's filter vocabulary cannot assert a value inside `data`, so
  the two booking scenarios assert plan shape and Jest pins the hour. Adding a
  `data` expectation to `run-eval.ts` is a harness pattern change.

## SA Review Notes

_SA to populate._

## QA Testing Report

_QA to populate._

## Commit Info

_RM to populate._
