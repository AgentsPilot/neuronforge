# Business OS Chat: follow-up queue after the ask-when-unsure cycle

> **Last Updated**: 2026-12-10
> Queued 2026-12-10, in priority order, while PR #785 was in flight. Nothing
> here is in #785 and nothing here may be slipped into it.

## Overview

The ask-when-unsure cycle closed the guessed-enum class and shipped in PR #785
(see [business-os-chat-ask-when-unsure-workplan.md](/docs/workplans/business-os-chat-ask-when-unsure-workplan.md)
for its three review rounds, its measurement and its open items). This file is
the queue of what comes next, ordered, with the evidence already gathered for
each so none of it has to be rediscovered.

**F-1 is first by the owner's decision, 2026-12-10**, because it is small, it is
proven, and it is the most likely of the three to move the suite.

---

## Table of Contents

- [F-1 — Ranking by how many, not only by money](#f-1--ranking-by-how-many-not-only-by-money)
- [F-2 — The owner-facing copy](#f-2--the-owner-facing-copy)
- [F-3 — QA pass 2 and the cycle's open items](#f-3--qa-pass-2-and-the-cycles-open-items)
- [Recorded for the gate, not queued](#recorded-for-the-gate-not-queued)
- [How any of this is measured](#how-any-of-this-is-measured)
- [Change History](#change-history)

---

## F-1 — Ranking by how many, not only by money

**The owner asked "which contact has the most booking?" and the chat said "I
didn't quite follow that."** Measured live on 2026-12-10, 37.3 seconds, three
model calls, then a dead end.

**The grammar already expresses it in one step.** Proven by calling the real
validator with the plan written by hand:

```
compute count(bookings) group_by 'contact' order_by total desc limit 1
→ VALID (0 problems)
```

**So the gap is in the prompt, and it is specific.** `planner/planTool.ts` holds:

| Rule | What it covers | Shape it names |
|---|---|---|
| `RANKING BY MONEY EARNED` | most profitable, best selling, biggest earner, הכי רווחי, el que más ingresos | `compute sum(amount) group_by <relation> order_by total desc` ✅ |
| `SUPERLATIVES` | the most, the highest, the best, top, הכי, el que más | "ONE find, ordered and limited — never an aggregate followed by a filter" |
| **missing** | **the most of something COUNTED: most bookings, most invoices, most enquiries** | — |

`SUPERLATIVES` actively misdirects for a counted ranking: a `find` cannot order
contacts by a count of their bookings, because the measure lives on the other
side of a relation. With the money rule shaped right next to it and nothing
covering counts, the model took the forbidden road — `group_by
'bookings.contact_id'` (rejected: a uuid no owner can read), then `$item` inside
a filter (forbidden outright) — and both repair rounds failed to find the shape
that was legal all along.

**The work:** generalise the existing ranking rule from "money earned" to any
measure, money **or** count, keeping its hard-won warnings (aggregate the net
field, exclude rows whose foreign key is null so the "—" bucket cannot win, name
the winner with `{sN.first.key}` and `{sN.first.value}`). One rule, generalised,
not a second rule added — a second one is how `SUPERLATIVES` and the money rule
came to contradict each other in the first place.

**Why this is allowed to be a prompt change**, given the brief's §7 warning that
reaching for a prompt rule is this project's biggest risk: that warning is about
the **grounding and enum** classes, where two prompt fixes were measured and
failed, one annotated "Do not try that again". This is a different thing — a
grammar pattern the prompt does not name, with a working rule of exactly that
shape beside it. The money rule is the evidence that a prompt rule carries this
class.

**It is still a prompt change, so:** it churns the 12,348-token prefix that is
byte-identical across every business on the platform, and it invalidates the
plan cache through `plannerVersion()`. It needs a cold measured run, and
`prompt-prefix.test.ts` must stay green.

**Scenarios to add to the golden set** (none exists today for a counted
ranking): "which contact has the most bookings", the Hebrew and Spanish forms,
and one where the answer is a tie, since `limit 1` silently picks one.

---

## F-2 — The owner-facing copy

All three are QA's findings from the cycle, all in the sentence the owner reads,
which is what slice 1 existed to produce.

1. **`saidWord` is interpolated unchecked**, so a malformed descriptor can render
   `You do not have a status called "steps[0]" for invoices.` No measured turn
   produced one, and `askSentenceHasNoJargon.guard.test.ts` bans exactly those
   shapes but passes only because the one production `saidWord` it sees is
   `archived`. This is brief §8 item 4 — "no jargon reaches an owner" — unmet on
   the single class that quotes free text.
2. **The Spanish templates do not agree with the label they interpolate.**
   Measured: `No tienes un prioridad llamado "critical" para tareas.` (→ `una
   prioridad llamada`); `¿Seguías refiriéndote solo a tareas con ese prioridad,
   o a todos?` (→ `esa`, `a todas`); `¿Solo las que están enviada o vencida, o
   todas las facturas?` (singular adjective against a plural). Hebrew was made
   gender-free after the LLM review; Spanish never was.
3. **Two Hebrew templates keep the same error**, and the handoff puts the article
   on the wrong word of a construct chain: `בדף האנשי קשר` → `בדף אנשי הקשר`.
   Correct for `חשבוניות`, `משימות` and `שירותים`; wrong for `אנשי קשר`, which
   is the entity behind `unidentified_subject` and `inherited_filter`.

Also here, cheap: `ConversationMemory.ts`'s `MAX_ASKED` comment and §3.1 of the
cycle workplan still say five ask classes; **eight** shipped.

---

## F-3 — QA pass 2 and the cycle's open items

- QA's pass 2 never ran: it hit the account's 5-hour limit with the golden-set
  figures in hand but not yet folded into its report. Resume it rather than
  starting a fresh pass; its first-pass report is already in the cycle workplan.
- **The false-ask figure must be re-derived by field, not by descriptor.**
  `validateSemanticTermNotBypassed` pushes one descriptor per **value**, so
  `status in [pending, in_progress]` reads as two false asks where the owner saw
  one question. `tasks.status` is one of the measured sentences, so this is live.
- `inherited_filter` asks a binary and offers chips for one branch only
  ("…, or all of them?" with chips `Customer | Lead`), so the answer the check
  exists to question is one tap and the other needs typing.
- A fifth previously-shipping behaviour change is live and unlisted: SA-D-5's
  derived cue means "how many confirmed bookings do I have" with no status
  filter now raises `dropped_grouping`.

---

## Recorded for the gate, not queued

**When the model returns malformed arguments there is no plan, so there is
nothing to ask about.** Measured live 2026-12-10: "what is my revenue in the past
month" raised two problems this cycle covers (an invented date, and
`transactions.amount` being ambiguous between `charged_amount` and `net_amount`)
and still ended in the generic "I didn't quite follow that", because the model
failed twice to emit valid tool arguments. With no plan there is no descriptor
and the ask mechanism cannot engage, so decision 3's "never a refusal" cannot be
honoured on that path. **Two of six turns in that session took it.** Whatever
fixes this is not an ask class; it is either output-shaping or a fallback that
can speak without a plan.

**Latency is the provider, not our code.** From `token_usage` for that session,
twelve calls: our overhead is 1.5-5s per turn and 90-95% of each turn is time
inside the OpenAI call. A clean turn is one call at ~2.5s; a repaired turn is
three calls at 9-13s, which is the repair rate showing up as latency rather than
cost. Two pathologies accounted for the worst turns: the session's first call
had no prefix cache at all (`cached_input_tokens` null, 13.3s against ~2.5s
warm), and one repair ran away to 1,500 output tokens over 34.3 seconds before
returning malformed arguments. **The lever on perceived speed is the repair
rate, not our code** — which is also what LLM-6 concluded from the other
direction.

**Still open from the cycle, unchanged:** the plan cache is dead in production
(26 distinct `catalog_version` keys since 2026-09-11, the previous four keys
holding 0 hits) while 1.6 embedding calls per plan are paid for its lookup;
`AnswerRenderer` still defaults to `'USD'` (the `2,050.00 $ ש"ח` bug); mutate
`data` values are never grounded; and the eval's statistical readout should move
to the attempt-level rate with paired per-scenario comparison (LLM-9).

---

## How any of this is measured

Non-negotiable, because each of these has already produced a wrong conclusion
once:

| Rule | Why |
|---|---|
| `--user=b509258d-0f79-43df-9ac0-0942086b0b58` on **every** run, and `seed-fixture --check` first | Omitting it scored 65/6/19 against the correct 72/4/14; `pickUser()` ranks by contact count while the fixture seeds a different fixed account |
| `--no-cache`, and read it cold | A warm suite compares a cold run against a warm one |
| Cut the `token_usage` window at the run's start | The eval writes into the same table it is measured from |
| Never group turns by `session_id` | Written on about 1 call in 11 |
| The repair rate's noise band is **at least 5.1 points** | Two runs of the *same build* gave 80.0 and 74.9 per 100. The baseline to beat is **74.9**, from the run that scored 72/4/14 |
| Scenario buckets move ±3 as noise; prefer the attempt rate | Baseline and after were both **222/270** |

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-10 | Created | Queued F-1 first at the owner's decision, with the validator probe proving the grammar already expresses a counted ranking, the `SUPERLATIVES`-versus-money-rule conflict that misdirects the model, and the live latency measurement showing 90-95% of a turn is provider time. F-2 and F-3 carry QA's unfixed findings from the cycle. |
