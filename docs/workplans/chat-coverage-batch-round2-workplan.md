# Workplan: chat coverage batch, round 2 (ranking, the second read, the id slot)

> **Last Updated**: 2026-12-10

**Developer:** Dev
**Branch:** `fix/chat-coverage-batch`
**Requirement:** verbal, from the 528-probe sweep re-run of 2026-12-10. Raw records:
`/private/tmp/claude-501/-Users-yaelomer-Documents-neuronforge/11e70116-5f68-4158-9581-88d061475970/scratchpad/shape-records.jsonl`
and `sweep-records.jsonl`.
**Date:** 2026-12-10
**Status:** Code Complete

## Overview

Three fixes asked for, each with a stated cause. Two of the three stated causes do not
survive measurement, so this plan records what was measured before it records what was
changed. The failures are real; the mechanisms are different.

---

## Analysis Summary

### The three premises, measured

| Premise as given | Measured | Verdict |
|---|---|---|
| "the catalog does not declare relations that exist in the database" | `bizql-coverage.ts` prints **RELATIONS — 57 declared / every foreign key between declared entities is reachable**. All nine named relations are declared: `tasks.contact`, `installments.invoice`, `refunds.transaction`, `page_views.page`, `link_clicks.link`, `plans.service`, `bookings.payment_plan`, `refund_requests.contact`, `abandoned_bookings.service` | **false** |
| "the advice 'group by the relation instead' is unfollowable" | `validatePlan` returns **0 problems** for the grouped-ranking plan on all eleven pairs, including every failing one | **false** — the shape was legal all along |
| "`target.find` may not accept a relation filter" | `validatePlan` returns **0 problems** for a relation predicate inside `target.find.where`, with one name field and with two | **false** — it accepts one |

So nothing is declared in this cycle. What is wrong is three other things, each
reproducible without a model call.

### FIX 1 — the planner finds the shape only for the three phrases the rule names

`RANKING ACROSS A RELATION` (added on this branch, `ef92e2bf`) names three cues:
"who books the most", "my busiest client", "the client with the most invoices", and one
worked example, "which contact has the most bookings". The sweep's passes are **exactly**
those: bookings-per-contact, invoices-per-contact, refund_requests-per-contact. Every
pair outside the cue list fails — including `tasks`-per-**contact**, which is the same
contact shape in different clothes. The rule is being matched as a phrase list, not as a
shape.

Two of the "passes" are also wrong answers, which the sweep scored `ok`:

```
which contact has the most invoices?            -> "ID: —"
which service has the most abandoned checkouts? -> "ID: —"
```

Both planned the right grouped shape with **no `is_not_null` on the foreign key**, so the
one bucket holding every row that has no contact / no service won the ranking and the
answer named nothing. The prompt has warned about this since `ef92e2bf`; warning is not
working.

And `which payment plan has the most bookings?` was refused for `group_by:
'bookings.payment_plan_id'` with the advice "group by the relation `payment_plan`
instead" — the check **already computes that relation** in order to say so
(`validatePlan.ts:1636`), and its own comment says "the fix is mechanical". It asks
instead of doing it, and the repair rounds did not comply, in English and in Hebrew.

### FIX 2 — the second read, not the missing sentence

The missing sentence is already defended as hard as this codebase can defend it:

- `answer` and `answer.text` are **both `required` in the tool schema**
  (`planTool.ts:549`, `:578`) with a comment recording the sweep that made them so;
- the repair frame on this branch already says *"plus answer.text as one sentence in the
  user's own language citing every step. Dropping a step or the sentence while fixing
  something else is a new defect, not a repair."*

So the frame covers it, and extending it further has nothing left to say. The regression
is the **other half of the user's own description**: "passed before with one step and now
plans two". The second read is what is new, and `4ce2d673` is what introduced it — the
sibling-disambiguation sentences. Read `proposals.meaning` as the model reads it:

> "the money lives on its milestones (installments) … Neither question sums this field."

Asked for the total of quotes, the model is told the figure it was about to sum is the
wrong one and where the real money lives. Two reads. `plans.meaning` names two siblings
in a sentence about totalling; `plan_subscriptions.meaning` names two more. The four
failures are `proposals`, `plan_subscriptions`, `refunds`, `plans` — the entities whose
lines gained a sibling.

The disambiguation is not being undone: it fixed measured wrong answers ($90.00 for "the
total of my payment plans"). What is missing is the rule that **naming a sibling chooses
between entities, it does not ask for both.**

### FIX 3 — the write target is held to a stricter grammar than a read, for no reason

Every normalisation in `normalizePlan` walks `step.where` and stops there. A mutate's
`target.find.where` and a `$find.where` inside `data` are never reached. Measured today,
the identical predicate:

| Where it sits | `{"field":"status","op":"eq","value":{"$semantic":"no_show"}}` |
|---|---|
| `step.where` | normalised to the plain string `"no_show"` — **legal** |
| `target.find.where` | untouched — **illegal**, "'no_show' is not a semantic term" |

That is the whole second objection on `Tal Omer no se presentó a su cita`. The maths
operators are worse there: `{"field":"start_time",">=":"…"}` in a target refuses with
**"'undefined' is not a valid operator"**, which the model cannot recognise as its own
output.

The first objection — `'Tal Omer'` in `bookings.contact_id` — is a followability defect
in the message. It ends "or filter on something else instead", naming nothing, while the
relation that carries the name is one lookup away and the `group_by` check three hundred
lines above already does that lookup.

**Not attempted:** rewriting `'Tal Omer'` into a relation predicate automatically. The
label spans `first_name` + `last_name`, so a single string has to be split across them,
and choosing that split is inference, not normalisation — the bar every rewrite in
`normalizePlan` has to clear.

---

## Implementation Approach

Where a fix can be made mechanical it is made mechanical, in `normalizePlan`, which is
the declared home for rewrites with exactly one correct reading. Where only the model can
decide, the prompt rule is restated as a **shape test** rather than a phrase list,
because a phrase list is what produced the three-pass-everything-else-fails pattern above
and because CLAUDE.md § Platform Design Principles rules it out.

No relation is declared, no entity is touched, no catalog meaning line is reverted.

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | three normalisations (fk `group_by`, the `—` bucket, normalise inside a write target) + the id-slot message naming its relation |
| `lib/business-os/bizql/planner/planTool.ts` | modify | `RANKING ACROSS A RELATION` as a shape test; one new core rule: one thing asked for is one read |
| `lib/business-os/bizql/__tests__/ranking-across-a-relation.test.ts` | create | the fk `group_by` rewrite, the `—` bucket exclusion, and the eleven pairs' legality |
| `lib/business-os/bizql/__tests__/normalise-reaches-a-write-target.test.ts` | create | parity between `step.where` and `target.find.where` |
| `lib/business-os/bizql/__tests__/planner-rules.test.ts` | modify if pinned | the two prompt rules are pinned by text |

## Task List

- [x] Step 1: measure the premises and record them ✅
- [x] Step 2: normalise a foreign-key `group_by` to its relation ✅ `groupByForeignKeyBecomesItsRelation`
- [x] Step 3: exclude the null-foreign-key bucket from a ranking that names one winner ✅ `aRankingCannotBeWonByNothing`
- [x] Step 4: reach inside `target.find.where` / `$find.where` with every normalisation ✅ `describedRowFilters`
- [x] Step 5: the id-slot refusal names its relation and the predicate to write ✅ `travelTheRelationInstead`
- [x] Step 6: `RANKING ACROSS A RELATION` becomes a shape test ✅
- [x] Step 7: one thing asked for is one read step ✅ folded into the existing FEWEST-steps rule, not a parallel one
- [x] Step 8: the grouped-compute fallback says its groups instead of "ID: —" ✅ (found while measuring step 3)
- [x] Step 9: tests, then the named Jest suites in full ✅ 40 new tests; 177 suites / 3396 passed / 0 failed
- [x] Step 10: the `send_portal_door` reading — measured, said, nothing changed ✅

## Verification

### The nine relations, against the live database

Zero-row select per foreign key and per label column, the technique
`scripts/schema-check.ts` uses. Read-only. Measured on `fix/chat-coverage-batch` at
`c2b91d4b`, against the live Supabase project in `.env.local`. **9/9 verified.**

| Relation | Foreign key (live) | Group label (live) |
|---|---|---|
| `tasks.contact` → contacts | `crm_tasks.contact_id` | `crm_contacts.first_name+last_name` |
| `installments.invoice` → invoices | `payment_plan_installments.invoice_id` | `payment_invoices.invoice_number` |
| `refunds.transaction` → transactions | `payment_refunds.transaction_id` | `payment_transactions.description` |
| `page_views.page` → pages | `website_page_views.page_id` | `website_pages.title` |
| `link_clicks.link` → links | `smart_link_clicks.smart_link_id` | `smart_links.name` |
| `plans.service` → services | `payment_plans.service_id` | `scheduling_services.service_name` |
| `bookings.payment_plan` → plans | `scheduling_bookings.payment_plan_id` | `payment_plans.name` |
| `refund_requests.contact` → contacts | `refund_requests.contact_id` | `crm_contacts.first_name+last_name` |
| `abandoned_bookings.service` → services | `abandoned_bookings.service_id` | `scheduling_services.service_name` |

Every one has a readable label, so no group is named by a uuid. Two are worth a second
look and neither is a blocker:

- **`link_clicks.link` travels `smart_link_id`, not `link_id`.** This is why the
  `group_by` rewrite matches on `field.column` from the catalog rather than stripping
  `_id` off the key — the string surgery would have missed this one relation.
- **`refunds.transaction` labels by `payment_transactions.description`**, which is free
  text and may be empty. A refund grouped by payment can therefore be labelled blank
  rather than wrongly; `resolveGroupLabels` keeps the raw id when a label resolves to
  nothing, so it degrades to an id for that row and not to a merged bucket. Flagged for
  SA, not changed: picking a different label field changes what every existing grouping
  of `transactions` is called.

`bizql-coverage.ts` before and after: **57 relations declared, 15 capability holes** —
identical, because nothing was declared.

### What is NOT verified here

The two prompt edits (steps 6 and 7) change text a model reads, and a prompt's effect is
only knowable from a sweep, which the user owns. Nothing in this cycle measured them.
What will: `which invoice has the most installments?`, `which contact has the most
tasks?`, `which page has the most visits?`, `which payment has the most refunds?`,
`which service has the most payment plans?` and the two Hebrew ranking probes for step 6;
`what is the total of my quotes?`, `what is the total of my plan subscriptions?`,
`מה הסכום הכולל של הזיכויים שלי?` and `¿cuál es el total de mis planes de pago?` for
step 7.

The four fixes that are **not** prompt edits are verified without a model call, and the
tests pin them: steps 2, 3, 4, 5 and 8.

## The `send_portal_door` question — leave it, and the premise is false

**Measured, not argued.** `requiresConfirmation()` in `MutateExecutor.ts:3372` is

```typescript
return action.requiresConfirmation || action.risk === 'delete' || action.risk === 'send';
```

`contacts.send_portal_door` is `risk: 'send'`, so the gate the chat route calls returns
**true** for it today. Run across the whole catalog, **no `send` or `delete` action is
ungated in chat** — the list is empty. The chat cannot send a client a portal link
without a confirmation card, and rendering action labels did not change that.

So: **leave it.** Not per-caller confirmation, and not a narrowed exemption — both would
be machinery for a hazard that is already closed, and narrowing the exemption would make
`catalog-drift.test.ts` fail on a declaration whose `false` is doing nothing.

What IS worth recording, because the next reader will believe otherwise: that `false` is
**inert on both paths**. On the chat path the `|| risk === 'send'` overrides it. On the
agent path it is never read at all — `catalog.schema.ts:420` says so in as many words,
"enforced in exactly one place — the chat route — so on the agent path it describes an
intention rather than a guarantee", which is why `movesMoney` exists as a separate flag.
The declaration's comment reasons about an unattended agent not being promptable, and it
is right about the agent, but the flag it sets is not what lets the agent through.

**Follow-up for SA, not done here:** a guard test pinning that every `risk: 'send'`
action is confirmed in the chat regardless of its flag. Today that holds by an `||` that
nobody has written a test for, so the exemption could become real by someone tidying
that expression. One test, no behaviour change.

## SA Review Notes

_SA to populate._

## QA Testing Report

_QA to populate._

## Commit Info

_RM to populate._

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-10 | Created | Round 2 of the chat coverage batch; three premises measured, two found false |
