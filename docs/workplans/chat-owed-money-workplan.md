# Workplan: F-0 — the owed-money figure in the Business OS chat

> **Last Updated**: 2026-12-10

**Developer:** Dev
**Branch:** `fix/chat-owed-money` (from `origin/main` @ `55d0367f`)
**Requirement:** [BUSINESS_OS_CHAT_FOLLOW_UP_WORKPLAN.md](/docs/workplans/BUSINESS_OS_CHAT_FOLLOW_UP_WORKPLAN.md) — F-0, measured and briefed by the owner 2026-12-10
**Status:** Code Complete

## Overview

The chat told the owner "Tal Omer owes you a total of $1,089.04." Measured
against the live database on account `c22f6871`, that figure is the sum of every
invoice whose status is not `paid`: $534.04 genuinely overdue, plus $555.00 of
refunded, partially-refunded and cancelled invoices counted at face value. It
also omitted $352.04 of `pending` payment-plan installments that are never
invoiced. Two errors in opposite directions, which is why the total looked
plausible. The defensible figure is $886.08.

This workplan adds two deterministic checks to `validatePlan.ts`, both reading
the catalog rather than naming a table or a status.

---

## Table of Contents

- [Analysis Summary](#analysis-summary)
- [Implementation Approach](#implementation-approach)
- [Files to Create / Modify](#files-to-create--modify)
- [Task List](#task-list)
- [SA Review Notes](#sa-review-notes)
- [QA Testing Report](#qa-testing-report)
- [Commit Info](#commit-info)
- [Change History](#change-history)

---

## Analysis Summary

**Why nothing objected.** `validateSemanticTermNotBypassed`
(`validatePlan.ts:2248`) is the check that should have caught
`status neq "paid"`, and it declines on purpose — positive membership only
(`op !== 'eq' && op !== 'in'` → `continue`). Its reason is sound and survives
this change intact: refusing `neq "paid"` for "any invoices past their due
date?" exhausted the repair rounds and killed the turn, so the owner got nothing
instead of a slightly broad answer.

**The distinction.** For a LIST a slightly broad set is tolerable. For a money
TOTAL a broad set is a wrong number: summing refunded and cancelled rows reports
money that is not owed. So the trigger is a money aggregate, not a filter shape.
`find` keeps today's behaviour, which is what preserves the due-date case.

**What the catalog already declares** (read as data; nothing is hardcoded):

| Where | Declares |
|---|---|
| `catalog.ts` ~`:806` | `invoices.status.semanticTerms.unpaid = ['sent','overdue']`, with the comment on why `refunded`/`partially_refunded` are excluded |
| ~`:818` | `invoices.status.semanticTermCues.unpaid` — 13 cue words in en/he/es, read by the validator only, never sent to the prompt |
| ~`:2167` | `installments.status.semanticTerms.unpaid = ['pending','overdue']` — "the same business rule as on invoices" |
| ~`:359` | `contacts.owes_money.expand` — BOTH routes as data: `invoices` and `installments`, each `{field:'status',op:'eq',value:{$semantic:'unpaid'}}` |
| ~`:668` | `invoices.meaning` already prescribes summing each route and adding them with `{= s1.value + s2.value }` |

**Touches:** `lib/business-os/bizql/planner/validatePlan.ts` only, plus tests and
golden-set scenarios. No prompt change (PR #786 is in flight on rule 10, and the
prompt is pinned by `callParams.boundary.step3.test.ts` and
`prompt-scope.test.ts`). No DB, no API route, no new pattern.

---

## Implementation Approach

### Check 1 — a money total must select exactly the declared set

`validateMoneyTotalSelectsDeclaredSet`. Fires when a step aggregates money
(`sum`/`avg` over a field the compiler would treat as money) **and** the request
carries a cue for a term declared on a field that step filters. The predicates
on that field must resolve to exactly the term's member set.

- `neq "paid"` selects 6 of 7 values, `unpaid` is 2 → objects
- `eq {"$semantic":"unpaid"}` and `in ['sent','overdue']` → silent
- a shape that is not a membership test (`gt`, `contains`, `is_null`) → silent,
  because the set cannot be read off the plan and refusing what we cannot see is
  how the previous attempt at this class killed turns
- every selected value named by the owner, on positive operators only → silent:
  "how much of what he owes is overdue" is a subset they asked for. Negative
  operators get no such escape, because the word they name is the EXCLUDED
  value, not the selected set — "how much does he owe that isn't paid" is
  exactly the measured bug.

### Check 2 — every declared route must be totalled

`validateEveryDeclaredRouteIsTotalled`. Fires when a cue is present and the plan
money-aggregates over an entity that is one of the routes declared in a
multi-route derived field's `expand`. The other declared routes must appear as
some step's entity. The routes are read from `expand`; no entity is named in
code. The repair instruction names the missing route, the predicate the route
itself declares, and the `{= sN.value + sM.value }` form `invoices.meaning`
already prescribes.

### Three decisions worth recording

**Both problems are HARD, not ask classes.** `ASK_CLASSES`,
`ASK_CLASS_PREFIXES`, `SOFT_PROBLEMS` and `ASK_INSTEAD_PROBLEMS` are untouched —
both lists derive from one table, so staying out of it makes these fatal by
construction. That is the right trade for this class: the owner said "owe"
plainly, so there is nothing to ask, and a turn that dies after three attempts
is better than a confident wrong figure about money owed. Both messages open
`steps[N]:`, which the ask table's guard forbids as a prefix, so they can never
be softened by accident.

**Cue words pool by TERM NAME across the catalog.** Only `invoices.status`
declares cues, and `installments.status` declares the same `unpaid` term with
the same business rule. Without pooling, check 2's repair instruction invites a
second step that check 1 cannot see — so the model could satisfy the fix by
writing `status neq "paid"` over installments and reporting cancelled periods as
owed. Pooling has exactly one effect today and it is that hole.

**`contacts.statement` is NOT the route, and the reason is measurable.** The
action exists, the chat can already reach it (`MutateExecutor`'s `statement`
handler, `risk: 'read'`), and its comment is right that hand-stitching this is
how a plausible wrong figure gets into an email chasing a client. But
`buildContactStatement` (`lib/payments/contactStatement.ts`) reads exactly two
tables — `payment_invoices`, filtered by the catalog's own `unpaid` statuses, and
`payment_transactions` filtered to `succeeded` — and never
`payment_plan_installments`. So routing the owed question there would have
returned $534.04: the over-count fixed, the $352.04 under-count untouched, and
now invisible behind a capability that looks authoritative.

That also reconciles the discrepancy the brief flagged. The catalog comment says
"money reaches a contact through invoices AND transactions"; `invoices.meaning`
says the second route is installments. **Both are true and they are about
different halves of a statement:** transactions are money RECEIVED (the "has
paid" column), installments are a second kind of money OWED. The statement has
two columns and only one debt route, so it is complete as a statement and
incomplete as an answer to "how much do they owe".

Two further reasons not to route, independent of that gap:

1. A capability returns a bundle, not a number. The owner asked for one figure,
   and `{= s1.value + s2.value }` is the shape the catalog already prescribes for
   it — teaching the planner to prefer an action here would make every "how much"
   question a routing decision.
2. A validator check applies to **any** plan the model writes, including the ones
   nobody anticipated. Routing only fixes the request we thought of.

**The follow-up this implies** (not in scope here, recorded for the queue):
`buildContactStatement` should gain the installments route, or its labels should
stop promising "what a client owes". Today an owner emailing a statement to a
client on a payment plan under-bills them, silently. That is the same class of
bug as F-0 on a path with no LLM in it.

---

### The whole surface, enumerated from the catalog 2026-12-10

Check 1 can only fire where a money field and a cued term meet on one entity.
That is three places today, and nothing in the code names any of them:

| Entity | Money field | Field | Term | Cues |
|---|---|---|---|---|
| `invoices` | `amount`, `refunded_amount` | `status` | `unpaid` | the 13 declared words (en/he/es) |
| `installments` | `amount` | `status` | `unpaid` | the same 13, via pooling by term name |
| `bookings` | `payment_amount` | `status` | `upcoming` | `confirmed` / `מאושרת` / `confirmada`, DERIVED from the single member value's labels by the existing `cuesFor` |

The third was not anticipated by the brief and is a real behaviour change: "how
much are my confirmed bookings worth" with `status neq "cancelled"` now objects
and is told to write `{"$semantic":"upcoming"}`. That is the same mistake about
a different kind of money, the objection is correct, and the likely shape
(`status eq "confirmed"`) is exact and stays silent. It is pinned both ways in
`owed-money-total.test.ts` § "it is not a rule about invoices" — which is also
what proves these checks are not a rule about invoices.

Check 2 can only fire on `contacts.owes_money`, the catalog's only multi-route
derived field.

### Existing golden-set scenarios: checked, none broken

`total-owed`, `total-owed-es` and `owed-total-by-person-he` all assert against
`invoices` and `assertPlan` matches the step that concerns the expected entity,
so the extra installments step check 2 now forces does not fail them.
`owed-by-unknown-person` passes `unmatched` on ANY step reporting it, and both
steps filter the same unmatched name. **Worth recording for QA:** those three
scenarios are satisfied by the invoice step alone, so they do not detect a
one-route plan. The four new scenarios do.

---

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | the two checks and their catalog readers |
| `lib/business-os/bizql/__tests__/owed-money-total.test.ts` | create | unit tests per check, positives and the negatives that matter |
| `tests/business-os-chat/scenarios.json` | modify | four golden-set scenarios asserting the plan (90 → 94; #786 adds three more, so expect a trivial conflict here) |

Nothing else. No prompt file, no ask table, no catalog edit, no migration. Every
incident comment in the files touched is preserved verbatim.

**Tests:** 30 unit tests in one new file, all passing.
`npx jest lib/business-os/bizql lib/business-os/llm app/api/business-os/chat-v4`
is 90 suites / 1570 tests green; `lib/business-os/catalog` and `lib/payments`
were run too (80 suites / 1702 passing) because both read the same declarations.
`npm run eval:chat` was deliberately NOT run: it costs real money and writes
into the table the measurements are read from. The owner owns that run.

---

## Task List

- [x] Step 1: read the brief, the catalog declarations, `validatePlan.ts`'s two semantic checks, the ask table and its guard
- [x] Step 2: confirm no production caller validates without a message except the three that legitimately do (saved plans, tapped alternatives, the bench)
- [x] Step 3: confirm `contacts.statement` cannot answer the question as built
- [x] Step 4: `moneyTotal`, the pooled cue reader and the selected-set reader
- [x] Step 5: check 1 — the set must be exact when money is totalled
- [x] Step 6: check 2 — every declared route must be totalled
- [x] Step 7: register both in `validatePlanWithAsks`
- [x] Step 8: unit tests, including the three pinned negatives
- [x] Step 9: golden-set scenarios in en, he, es, plus the second route
- [x] Step 10: run `npx jest lib/business-os/bizql lib/business-os/llm app/api/business-os/chat-v4` in full
- [x] Step 11: clear the Jest cache

---

## SA Review Notes

_SA to populate._

---

## QA Testing Report

_QA to populate._

---

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-10 | Created | F-0 implemented: two catalog-driven checks in `validatePlan.ts`, unit tests, four golden-set scenarios. No prompt change, no ask-class change. |
