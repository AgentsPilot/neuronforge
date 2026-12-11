# Workplan: a request to DO something must plan the write that does it

**Developer:** Dev
**Branch:** `fix/chat-write-steps` (off `origin/main`)
**Requirement:** none — five fixes handed over from a 564-probe sweep run on 2026-12-10 against account `c22f6871`
**Raw evidence:** `sweep-records.jsonl` and `shape-records.jsonl` (one JSON object per probe, with the plan and the rendered answer)
**Date:** 2026-12-10
**Status:** Code Complete

---

## Analysis Summary

Everything here is in the Business OS chat planner stack:

| Area | Files |
|---|---|
| Plan validation | `lib/business-os/bizql/planner/validatePlan.ts` |
| Planner prompt rendering | `lib/business-os/bizql/planner/catalogPrompt.ts` |
| Repair loop | `lib/business-os/bizql/planner/Planner.ts` |
| Catalog declarations | `lib/business-os/catalog/catalog.ts` |

No database, no route, no UI. One golden-set scenario file.

---

## Implementation Approach

### Fix 1 — a two-step write degenerates into just the lookup

Measured in all three languages: `"cancel my booking with Tal Omer tomorrow"` →
`find:contacts select ["id"]` → "contact: 1". Eight failures share the shape.

**The deterministic signal: the plan has no output.**

A `find` step PRESENTS NOTHING when its `select` is non-empty and every selected
key is a field the catalog types `uuid`, and it has no `include`. A step FEEDS
NOTHING when no other step references it. When EVERY step in a plan is such a
find, the plan computes nothing, lists nothing a reader can see, and writes
nothing — whatever was asked, this plan cannot answer it.

Why it is sound:

- It reads no intent. No verb list, no language, no entity named in code. The
  only inputs are `field.type` from the catalog and the reference graph of the
  plan's own steps.
- Selecting only ids has exactly one use in this grammar: handing a row to a
  write. `resolveTarget`/`resolveWrites` exist for that. If nothing consumes it,
  the resolution is dangling by construction.
- Measured against all 564 probes it fires on the 8 reported failures plus 6
  more of the same shape, and on nothing that was passing. Every plan containing
  a `compute`, an `analyse`, a `mutate`, a `for_each`, an `include`, or a find
  with a readable column is untouched — which is what keeps the two known
  near-misses silent (`how many installments do I have?` has a compute;
  `muéstrame visitas con el nombre del página` has an include).

Hard, not askable, three repair rounds, and the message offers `clarification`
as the third branch so a request no action can satisfy has somewhere to go.

### Fix 2 — invented actions and relations

`"send Tal Omer the intake form"` planned `emails.send` (no such action) and
`"envía a Tal Omer un enlace para reservar"` planned `links.contact` (no such
relation), while `bookings.send_intake` and `contacts.invite` both exist.

The catalog carries `labels.{en,he,es}` on every action and **the prompt never
rendered them** — the `a:` line is keys and flags only. So `send_intake` reaches
a Spanish or Hebrew reader as an English identifier with no description, and the
planner's own rule says "if an action's LABEL describes what the user is asking,
call it", about a label it has never been shown. Same defect, same fix, as the
two already recorded in this file: derived fields were unfindable until their
labels were rendered, and entity aliases until they were put on the header line.

Render the action label in the reader's language. No new action, no planner-side
case.

### Fix 3 — `target.id` given an object

`"refund the 50 dollars Tal Omer paid"` → `target.id '[object Object]' is not a
row id`. Nothing in our code stringifies it: `target.id` is typed `string`, the
model put an OBJECT there, and the message interpolated it. Two parts:

1. `target: {id: {"$find": {...}}}` is the described-row form written into the
   id slot. Normalise it to `target: {find: ...}` — one correct reading, the
   same bar the operator aliases clear.
2. Any other non-string `target.id` gets a message that QUOTES WHAT WAS WRITTEN
   as JSON. `'[object Object]'` tells the model nothing about its own output, so
   the repair cannot be followed.

### Fix 4 — the owed-money repair does not land in he/es

`validateEveryDeclaredRouteIsTotalled` lives on `fix/chat-owed-money`, not on
`main`, so the check is not in this branch and the turn cannot be replayed end
to end here. The REPAIR ROUND can be: the real prompt, the first attempt's
plan, and the problem strings recorded verbatim in the sweep.

Replayed with the single route objection, the repair lands 17 times in 18, in
every language and under both frames — so the stated diagnosis ("the
instruction is unfollowable in he/es") is **wrong**. Replayed with the TWO
objections the measured plan actually drew (its filter was `status neq "paid"`,
which also trips the declared-set check), the old frame drops the second step
in 8 runs of 9, in English as readily as in Hebrew:

| | old frame | new frame |
|---|---|---|
| en | 1 step × 3 | 2 steps × 3 |
| he | 1 step × 2 | 2 steps × 3 |
| es | 1 step × 3 | 2 steps × 3 |

The defect is not about language. Given two objections the model fixes the one
it can edit in place and drops the step the other was about, and nothing in the
frame says `emit_plan` REPLACES the plan:

> That plan is invalid: - … Fix these problems and call emit_plan again.

So the fix is in the frame, in `Planner.ts`, where it composes with that check
when it lands and helps every multi-part repair. One half is unexplained and
stays that way: the measured he/es failures also arrived with no `answer.text`,
and every replay kept its sentence.

### Fix 5 — catalog wording

(a) `plans` vs `plan_subscriptions` and `transactions` vs `installments`:
rewrite the four `meaning` lines so each says what one ROW is and what totalling
it gives. Catalog data only.

(b) `channel_connections` Hebrew label `חשבונות מחוברים` loses to `invoices`'
alias `חשבונות`, because Hebrew entity matching is a substring test. Give it a
label built on `ערוצים` instead, and plural `activities` becomes "activities".

---

## Files to Create / Modify

| File | Action | Reason |
|------|--------|--------|
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | Fix 1 check; Fix 3 normalisation + message |
| `lib/business-os/bizql/planner/catalogPrompt.ts` | modify | Fix 2 action labels |
| `lib/business-os/bizql/planner/Planner.ts` | modify | Fix 4 repair frame |
| `lib/business-os/catalog/catalog.ts` | modify | Fix 5 meanings and labels |
| `lib/business-os/bizql/__tests__/plan-has-an-output.test.ts` | create | Fix 1 |
| `lib/business-os/catalog/__tests__/action-labels-reach-the-prompt.test.ts` | create | Fix 2 |
| `lib/business-os/bizql/__tests__/described-target-in-the-id-slot.test.ts` | create | Fix 3 |
| `lib/business-os/bizql/__tests__/repair-returns-a-whole-plan.test.ts` | create | Fix 4 |
| `lib/business-os/catalog/__tests__/sibling-entities-are-distinguishable.test.ts` | create | Fix 5 |
| `tests/business-os-chat/scenarios.json` | modify | 7 golden-set scenarios, additive |
| `lib/business-os/llm/__tests__/__snapshots__/callParams.boundary.step3.test.ts.snap` | modify | the planner system-prompt digest, which action labels move by design |

`label-collision.test.ts` was left alone. A catalog-wide Hebrew SUBSTRING rule
cannot be added: `abandoned_bookings`, `installments`, `plans` and
`plan_subscriptions` all already contain a shorter entity's Hebrew form, and
they are correct to — Hebrew glues prefixes onto nouns, so a longer name always
contains a shorter one. The invariant that CAN be asserted is in the new file:
an entity whose Hebrew label collides must declare a Hebrew ALIAS, because the
header line renders aliases and never the Hebrew label. `channel_connections`
was the only violator.

---

## Task List

- [x] Step 1: read the raw records and the planner stack ✅
- [x] Step 2: Fix 1 — `validatePlanProducesSomething` ✅
- [x] Step 3: Fix 2 — render action labels ✅
- [x] Step 4: Fix 3 — described target in the id slot ✅
- [x] Step 5: Fix 4 — repair frame asks for a whole plan ✅
- [x] Step 6: Fix 5 — catalog meanings and Hebrew labels ✅
- [x] Step 7: unit tests, one per fix — 46 new tests across 5 files ✅
- [x] Step 8: golden-set scenarios — 7, additive ✅
- [x] Step 9: four folders in full, 101 suites / 1,996 tests green ✅
- [x] Step 10: live probe of the measured utterances, plan only ✅

## Measured After

Plan-only probes against the same account, 24 utterances, nothing executed.

| Utterance | Before | After |
|---|---|---|
| cancel my booking with Tal Omer tomorrow (en, es) | `find:contacts` → "contact: 1" | `mutate:bookings.cancel` |
| send Tal Omer a quote for a consult (en) | `find:contacts` | `+ mutate:proposals.create_and_send` |
| stop Tal Omer's payment plan (en, es, he) | `find:plan_subscriptions` | `mutate:plan_subscriptions.cancel` |
| mark my booking with Tal Omer as done (en) | `find:contacts` | `mutate:bookings.complete` |
| שלח את חשבונית INV-00023 ללקוח | `find:invoices` → "חשבונית: 1" | `mutate:invoices.send` |
| send Tal Omer the intake form (en, he) | `emails.send` — no such action | `send_portal_door` with `door:"intake"` |
| שלח לטל עומר קישור לקבוע תור | invented relation | `send_portal_door` with `door:"book"` |
| refund the 50 dollars Tal Omer paid | `target.id '[object Object]'` | `mutate:transactions.refund` |
| what is the total of my payment plans? | `plan_subscriptions` → $90.00 | `compute:plans sum(total_amount)` |
| הצג לי את החשבונות המחוברים שלי | `find:invoices`, unpaid bills | `find:channel_connections` |
| כמה חשבונות מחוברים היו לי בחודש שעבר? | `compute:invoices` → 2 | `compute:channel_connections` |
| כמה תשלומי תוכנית יש לי? | `plan_subscriptions` | `compute:installments` |
| how many activities do I have? | ungrammatical probe | `compute:activities` |

### Still open, measured and not fixed

1. **"send Tal Omer a link to book a time" (en)** re-plans as
   `find contacts select ["id","email"]`. `email` is readable, so Fix 1 is
   silent by design and the turn still ships a bare count.
2. **`contacts.invite` in es** now reaches the right action and fails on a
   missing `target`, three rounds running. Progress from an invented relation,
   not a fix.
3. **"מה הסכום הכולל של התוכניות תשלומים שלי?"** sums `plans.total_amount` AND
   `plan_subscriptions.installment_amount` and adds them, twice in two runs,
   despite the meaning line forbidding exactly that. A price list plus a set of
   clients is not a figure about anything.
4. **`contacts.send_portal_door` is `requiresConfirmation: false` at `send`
   risk** and Fix 2 is what made the chat able to find it. It is on
   `catalog-drift.test.ts`'s `CONFIRMATION_EXEMPT` list deliberately, for the
   unattended mailbox agent. From chat the owner is present and asked for it,
   but the exemption was not written with this caller in mind — **SA call.**

## SA Review Notes

## QA Testing Report

## Commit Info
