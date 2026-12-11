# Workplan: Chat Time-Window Handling

> **Last Updated**: 2026-12-10

**Developer:** Dev
**Requirement:** none written — the task was briefed directly, with the measurement attached (300-probe sweep, 2026-12-10)
**Branch:** `fix/chat-date-windows` (from `origin/main`)
**Date:** 2026-12-10
**Status:** Code Complete

## Overview

"how many invoices did I have last month?" and "כמה פגישות היו לי בחודש שעבר?"
both raised the `invented_date` ask and asked the owner which day they meant.
A 300-probe sweep on 2026-12-10 counted **15 false asks** from this one cause,
making it the most frequent defect in the product. This workplan records the
two-part fix: the planner rule that never mentioned the offsets, and the two
units the grammar could not express at all.

## Analysis Summary

| Layer | What it already did | What was wrong |
|---|---|---|
| `lib/business-os/bizql/dates.ts` | `finishDate` destructures `{days, weeks, months}` and applies all three | nothing — `months` worked the whole time |
| `lib/business-os/bizql/types.ts` | `DateExpr.offset` declares `days`/`weeks`/`months`; `DATE_ANCHORS` lists 17 anchors | no `years`; no quarter or year anchor |
| `lib/business-os/bizql/planner/planTool.ts` | rule 6 teaches the anchors | said only `All of these take an optional {"offset":{"days":N}} for a window.` — so `weeks` and `months` were never advertised |
| `lib/business-os/bizql/planner/validatePlan.ts` | a 4th copy of the anchor list | not pinned by any guard (see SA note below) |

The model, told only about `days`, wrote an absolute `YYYY-MM-DD`; the digit
rule in `validateNamedDateHasDigits` correctly objected that no number in the
request could have produced one, and the turn became a question.

## Implementation Approach

**Part 1 — the prompt.** Rule 6 is **extended in place**, not duplicated. A
second date rule is how `SUPERLATIVES` and the money-ranking rule came to
contradict each other. Every existing warning is preserved verbatim, including
"A WEEKDAY IS NEVER A YYYY-MM-DD" and the `YYYY-MM-DD`-only-for-a-numbered-day
instruction. Added: all four offset units, the composition of "last month" /
"last quarter" / "last year", and the two-bound form of a period (`gte` the
start, `lt` the start of the next one) including a range named by its ends.
Rule numbering is derived from position and the rule stayed in place, so the
numbers the prompt-scope pin asserts did not move.

**Part 2 — the grammar.** `start_of_quarter`, `end_of_quarter`,
`start_of_year`, `end_of_year` in all four copies of the anchor list, and a
`years` offset applied **in the same pass as `months`** so the day-of-month
clamp runs once. `end_of_*` is the exclusive upper bound, matching
`end_of_week` / `end_of_month`. Quarters are calendar quarters: nothing in the
product records a fiscal year, and guessing one would answer over three months
the owner never named.

## Files Created / Modified

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bizql/planner/planTool.ts` | modify | rule 6 extended; the schema's anchor copy gains the four anchors |
| `lib/business-os/bizql/types.ts` | modify | four anchors in `DATE_ANCHORS`; `years` on `DateExpr.offset` |
| `lib/business-os/bizql/dates.ts` | modify | four resolver cases; `years` beside the months arithmetic; four `ANCHOR_WORDS` entries in en/he/es |
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | the 4th copy of the anchor list |
| `lib/business-os/bizql/__tests__/date-anchors.test.ts` | modify | quarter, year and `years` unit tests; the validator guard made real; `ANCHOR_WORDS` pinned |
| `lib/business-os/bizql/__tests__/dst-anchors.test.ts` | modify | quarter and year bounds across four real DST transitions |
| `lib/business-os/llm/__tests__/callParams.boundary.step3.test.ts` | modify | character-count history entry for the prompt change |
| `lib/business-os/llm/__tests__/__snapshots__/callParams.boundary.step3.test.ts.snap` | modify | the hashed prompt, deliberately re-recorded |
| `tests/business-os-chat/scenarios.json` | modify | 8 probes: last month, this month, last quarter, this year, a named day, a two-month range |

## Task List

- [x] Step 1: read `dates.ts`, `types.ts`, `planTool.ts`, `validatePlan.ts` and both pinning tests
- [x] Step 2: locate every copy of the anchor vocabulary (four source copies, plus `ANCHOR_WORDS`)
- [x] Step 3: extend rule 6 in place with the offset units and the two-bound form
- [x] Step 4: add the four anchors to all four copies and `ANCHOR_WORDS`
- [x] Step 5: add the `years` offset, folded into the months arithmetic
- [x] Step 6: unit tests for each anchor and the offset, including DST-sensitive cases
- [x] Step 7: make the validator drift guard actually drive `validatePlan` (it did not)
- [x] Step 8: 8 golden-set probes, English and Hebrew
- [x] Step 9: record the character-count change and re-record the boundary snapshot
- [x] Step 10: `npx jest lib/business-os/bizql lib/business-os/llm app/api/business-os/chat-v4` — 89 suites, 1,578 tests, all green

## Measurements

| Figure | Before | After | Delta |
|---|---|---|---|
| `PLANNER_SYSTEM_PROMPT` | 16,984 | 17,871 | +887 |
| Read-only assembly (`actions: false`) | 11,401 | 12,288 | +887 |
| System message in the T3-S snapshot (prompt + catalog) | 36,386 | 37,273 | +887 |
| `JSON.stringify(buildPlanTool())` | 11,965 | 12,081 | +116 |

`plannerVersion()` therefore moves, which invalidates every stored plan: any
before-and-after on the chat golden set must use `--no-cache`.

## Pins Updated

| Pin | Fired? | What was done |
|---|---|---|
| `lib/business-os/bizql/__tests__/prompt-scope.test.ts` | **no** | rule 6 was extended in place and numbering is derived from position, so `'6. For anything relative in time'` still holds. The trimming tripwire still saves 5,583 characters. Nothing to update |
| `lib/business-os/llm/__tests__/callParams.boundary.step3.test.ts` | yes | history entry added naming the measure, the delta, and the three other snapshot lines that moved with it; snapshot re-recorded with `-u` afterwards |

## SA Review Notes

Three things for SA, each a finding rather than a question:

1. **`DATE_ANCHORS` is declared FOUR times, not twice** — `types.ts:51`,
   `planner/planTool.ts:187`, `planner/validatePlan.ts:994` and the resolver's
   own `switch` in `dates.ts`. The brief named two.
2. **The drift guard did not cover the validator's copy.** The case named
   *"the validator accepts every anchor the resolver does"* in
   `date-anchors.test.ts` only ever called `resolveDateExpr`. Adding
   `start_of_quarter` everywhere except the validator would have left the suite
   green while every plan using it was refused one layer later, reported to the
   planner as an invented anchor. There is now a case that drives a real plan
   through `validatePlan` for every anchor; mutation-checked by removing one
   anchor from the Set, which fails it.
3. **Three things deliberately NOT changed**, each a separate decision:
   - `ANCHOR_PREFERENCE` in `dates.ts` (the anchorizer) gained no quarter or
     year candidate. It rewrites an absolute date into an anchor resolving to
     the same day, and the preference order encodes what a date *meant*;
     adding year and quarter bounds there changes which anchor wins on 1
     January. Worth doing, needs its own thought.
   - The `invented_date` repair hint in `validatePlan.ts` still says
     "use today/tomorrow/start_of_week and an offset" and does not mention the
     month, quarter or year anchors. The prompt now does.
   - `docs/workplans/business-os-chat-ask-when-unsure-workplan.md` §C-II
     records "the fix that makes it green is a month or year anchor in
     `dates.ts` ... **SA to rule**". That is this change. The `between-two-dates`
     scenario should now be answerable; it is for the eval to say.

## QA Testing Report

_QA to populate. The chat golden set was NOT run here: it costs real money and
writes into the table the measurements come from. It is the owner's to run, with
`--no-cache`._

## Commit Info

_RM to populate. One commit on `fix/chat-date-windows`; not pushed, no PR._

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-10 | Created | Both parts implemented, 42 new unit tests, 8 new golden-set probes |
