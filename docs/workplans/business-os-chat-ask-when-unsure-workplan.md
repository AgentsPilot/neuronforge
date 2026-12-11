# Workplan: Business OS Chat, Ask When Unsure (Slices 1 and 2)

> **Last Updated**: 2026-12-09

**Developer:** Dev
**Requirement:** [BUSINESS_OS_CHAT_ASK_WHEN_UNSURE_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_CHAT_ASK_WHEN_UNSURE_REQUIREMENT.md) (including its `## SA Requirement Review`, findings SA-R-1 to SA-R-15)
**Shared brief:** `/Users/yaelomer/.claude/plans/let-s-pause-the-new-enumerated-quail.md` (not re-derived here)
**Date:** 2026-12-09
**Branch:** `fix/one-chat-stack` (confirmed with `git branch --show-current`). See [Branch and tree hygiene](#19-branch-and-tree-hygiene) — this branch already carries slice 0 uncommitted, plus one unrelated body of work, and RM must rule on whether slices 1 and 2 belong on it.
**Status:** Code Complete, second round (F-2 rebuilt, Hebrew fixed; T19 is QA's measurement run). Three reviews landed on the first implementation — SA's code review (SA-C-1 to SA-C-13), a second architect's (ARCH-1 to ARCH-13) and an LLM specialist's (LLM-1 to LLM-13). Two of them independently measured that F-2 should not ship as scoped; it was rebuilt on the signal they converged on. See §20. Nothing is committed.

## Overview

This cycle makes the Business OS chat ask a real question instead of answering on a value the owner never said. Slice 1 turns the clarification into an owner-facing sentence in the owner's language, built from catalog labels, and stops the validator's internal problem string from reaching the owner or the next prompt. Slice 2 adds the deterministic checks that notice a guessed value in the first place, and routes them to that sentence rather than to a shipped plan or a dead turn.

The plan is written against what the code does **today**, measured on 2026-12-09 with three live planner probes on the fixture account. Those probes changed three things about the shape of the work, including the mechanism behind the flagship scenario, and the differences are recorded in [What the probes found](#4-what-the-probes-found-measured-today) and [Contradictions](#5-contradictions-i-found) rather than quietly absorbed.

---

## Table of Contents

1. [Analysis summary](#1-analysis-summary)
2. [The three statements SA asked for](#2-the-three-statements-sa-asked-for)
3. [The ask descriptor: the one new pattern](#3-the-ask-descriptor-the-one-new-pattern)
4. [What the probes found (measured today)](#4-what-the-probes-found-measured-today)
5. [Contradictions I found](#5-contradictions-i-found)
6. [Decision on SA-R-6](#6-decision-on-sa-r-6)
7. [Which problem classes get a question](#7-which-problem-classes-get-a-question)
8. [The offering rule and the one constant](#8-the-offering-rule-and-the-one-constant)
9. [Never the same question twice](#9-never-the-same-question-twice)
10. [The panel](#10-the-panel)
11. [Files to create / modify](#11-files-to-create--modify)
12. [Task list](#12-task-list)
13. [The six target scenarios](#13-the-six-target-scenarios)
14. [Test plan](#14-test-plan)
15. [Measurement plan](#15-measurement-plan)
16. [What I will not do](#16-what-i-will-not-do)
17. [Out of scope](#17-out-of-scope)
18. [Open questions for SA](#18-open-questions-for-sa)
19. [Branch and tree hygiene](#19-branch-and-tree-hygiene)
20. [SA Review Notes](#sa-review-notes)
21. [QA Testing Report](#qa-testing-report)
22. [Commit Info](#commit-info)
23. [Change History](#change-history)

---

## 1. Analysis summary

Read in full before planning: the shared brief; the requirement including the SA review; `validatePlan.ts` (2,923 lines, with the soft/ask machinery, `saidIt`, both message-grounded checks, `validateLiteralAgainstEnum`, `validateNoFabricatedThreshold`, the fan-out licence and the `validatePlan` signature); `Planner.ts` (the cache-validate path at `:312`, the vocabulary load at `:449`, the repair loop at `:860`, the ask branch at `:896-932`); `app/api/business-os/chat-v4/route.ts` (the response type at `:290-379`, the planning call, the `debug` block at `:1602`, the clarification branch at `:1618-1624`, the `loadUserEnumLabels` call at `:1738`); `describePlan.ts` in full; `ConversationMemory.ts`; `catalogPrompt.ts` (`renderUserVocabulary`, `loadUserEnumLabels`); `resolveTarget.ts`; `PendingChoiceStore.ts` (the ordinal vocabulary); `dates.ts` (`containsCalendarDate`, `ANCHOR_WORDS`); `ChatCommandPanel.tsx` as it stands in the working tree; `tests/business-os-chat/run-eval.ts` and `scenarios.json`.

What the work touches:

| Layer | Involvement |
|---|---|
| `lib/business-os/bizql/planner/validatePlan.ts` | Where every new deterministic check lands. Gains an additive second entry point that returns typed ask descriptors alongside the existing `string[]`. The `string[]` contract and all four existing callers are untouched. |
| `lib/business-os/bizql/planner/askDescriptor.ts` (new) | The descriptor type, the ask-class table that drives both problem lists, the stable ask key, and the one offering constant. |
| `lib/business-os/bizql/render/describeAsk.ts` (new) | Where the sentence is built, from catalog labels, in the owner's language. Neighbour of `describePlan.ts` and modelled on it. |
| `lib/business-os/bizql/planner/Planner.ts` | Chooses which ask to raise, skips one already asked this turn-chain, returns it as a typed object instead of a raw problem string. |
| `lib/business-os/bizql/memory/ConversationMemory.ts` | One additive field holding ask-class keys, added to `save()`'s whitelist. |
| `lib/business-os/bizql/dates.ts` | One widening: `containsCalendarDate` is blind to ISO date**times**, which is how one of the six targets ships an invented date today. |
| `app/api/business-os/chat-v4/route.ts` | Renders the descriptor, returns the sentence plus optional offered values, stores the sentence (never the problem) as `pendingQuestion`, records the ask key, puts the suppressed plan in the dev-only `debug`. |
| `components/business-os/ChatCommandPanel.tsx` | One new message type rendering the existing chip component. No existing contract changes (SA-R-7). |
| `tests/business-os-chat/run-eval.ts` | Two harness repairs that the measurement depends on, and the false-ask computation. |
| `lib/business-os/bizql/__tests__/` | The guards named by AC-1, AC-2, AC-13, AC-20, AC-21, AC-22 and the per-family unit tests. |

No database access is added. No model call is added; this cycle removes them. No prompt wording is changed for the enum or grounding families (C-1, AC-14). Rule 3: every file in the diff is already `console.*`-free, verified by grep, so there is no conversion debt to flag (SA-R-15 reached the same result).

---

## 2. The three statements SA asked for

SA's conditions for approval end with: *"The workplan must state, in its own words, where the sentence is built, what the grounding haystack is, and which problem classes move."* Here they are, together, before any detail.

**Where the sentence is built.** In a new render-layer module, `lib/business-os/bizql/render/describeAsk.ts`, from a typed descriptor. Nothing parses a problem string, anywhere, ever (SA-R-4). `validatePlan` stays synchronous, DB-free and language-free, and keeps returning `string[]` to its four existing callers; the descriptor rides out of a second, additive entry point. The route renders the descriptor, because the route is the only layer that holds the owner's `language` and can load their own enum labels.

**What the grounding haystack is.** The owner's current message, plus the pending question we asked them, plus the previous turn's utterance, and nothing older (SA-R-12a, SA's own recommendation). Two refinements that the probes forced:

- The previous turn's utterance is the **immediately** previous one. Two turns back is deliberately out, and that is what makes `carry-over-filter-not-inherited` work: on its third turn the inherited `stage` filter is grounded only in turn one, so the check must not see turn one.
- `context.lastAnswer` (the sentence we last printed, figures and all) is used **only negatively**: a figure that appears there and is then used as a filter value is *our* number, not the owner's datum, so finding it in the haystack must not ground anything. This is the `figure-is-not-a-filter-value` failure, and it is the one place where "the owner said it" and "it is grounded" come apart.

**Which problem classes move.** Five ask classes, one of which exists today. Exactly one previously-shipping behaviour changes, as Q-C ruled; three previously-**fatal** behaviours become questions, which is new information from the probes and is the single biggest thing for SA to rule on. The table is [section 7](#7-which-problem-classes-get-a-question).

---

## 3. The ask descriptor: the one new pattern

This is the pattern SA approved under CLAUDE.md rule 7. It is additive, fully typed, and it is the only new pattern in the cycle.

### 3.1 The type

**File:** `lib/business-os/bizql/planner/askDescriptor.ts` (new)

```ts
/**
 * One ask class per problem class that may become a question.
 *
 * A STABLE KEY rather than a sentence, because three things need it and none of
 * them can use prose: the "never the same question twice" cap (decision 8), the
 * per-family observability figure, and the false-ask measurement.
 */
export const ASK_CLASSES = [
  'ungrounded_filter_value',  // F-2
  'dropped_grouping',         // F-3
  'invented_date',            // F-1
  'invented_figure',          // F-4, intra-plan and cross-turn
  'unidentified_subject',     // F-5
] as const;

export type AskClass = (typeof ASK_CLASSES)[number];

export interface AskDescriptor {
  askClass: AskClass;
  /** Catalog entity key. Resolved to a label before it is ever shown. */
  entity: string;
  /** Catalog field key, when the ask is about one field. */
  field?: string;
  /**
   * The owner's own word that could not be resolved, verbatim from their
   * message, when there is one. Q-3: "archived" is their word and the question
   * uses it.
   */
  saidWord?: string;
  /** The value the plan guessed, for logs and for the question's framing. */
  guessed?: string;
  /**
   * Stored enum values that COULD be offered. Whether they are, and what they
   * read as, is decided in the render layer, which is the only layer that knows
   * the owner's language. Storage tokens only; never labels.
   */
  offerable?: string[];
  /** The problem string this descriptor accompanies. Logs and `debug` only (S1-R6, AC-4). */
  problem: string;
}

export interface PlanAsk {
  descriptor: AskDescriptor;
  /**
   * True when this class was already asked in this turn-chain, so the chat
   * stops and names the page instead of asking again (decision 8, SA-R-13).
   */
  exhausted: boolean;
  /**
   * The plan that existed when the check fired, for the false-ask measurement.
   *
   * It rides HERE and not on `PlanOutcome.plan`, which stays deliberately empty
   * on the ask path, and the route puts it in `debug.suppressedPlan` and never
   * in `debug.plan`: the eval reads `debug.plan` as the plan that shipped
   * (SA-W-3).
   */
  suppressedSteps?: unknown[];
}

/** `ungrounded_filter_value:invoices.status`. Stable across rewordings of the sentence. */
export function askKey(descriptor: AskDescriptor): string;
```

No `any`, anywhere in it (rule 6). `offerable` carries storage tokens and not labels on purpose: the validator has no language, and a descriptor that already contained Hebrew would mean the sentence was half-built in the wrong layer.

### 3.2 Where it is produced

Inside `validatePlan.ts`, by the checks themselves, pushed into an `asks: AskDescriptor[]` sink that sits beside the existing `problems: string[]` sink. The existing call style is unchanged (`problems.push(...)` stays exactly as it is, comments and all); a check that can become a question pushes one descriptor as well.

The entry point is additive:

```ts
/** What the checks may read about the turn. Optional, so every existing caller compiles. */
export interface GroundingRequest {
  message: string;
  /** The question we asked and are awaiting an answer to. */
  pendingQuestion?: string;
  /** The immediately previous utterance. Nothing older (SA-R-12a). */
  previousUtterance?: string;
  /** The sentence we last printed. Used only to REFUSE grounding (F-4 cross-turn). */
  lastAnswer?: string;
  /** This business's own words for its own enum values, already loaded by the planner. */
  userEnumLabels?: Record<string, Record<string, string>>;
}

export function validatePlanWithAsks(
  plan: Plan,
  request?: GroundingRequest
): { problems: string[]; asks: AskDescriptor[] };

/** Unchanged signature, unchanged return, unchanged four callers. */
export function validatePlan(plan: Plan, userMessage?: string): string[];
```

`validatePlan` becomes a one-line wrapper over `validatePlanWithAsks`. The comment at `:1661` ("one contract, a list of strings, and four callers") stays true and stays in place: that contract is not broken, it is the one the wrapper keeps.

### 3.3 Where it is rendered

**File:** `lib/business-os/bizql/render/describeAsk.ts` (new), modelled line for line on `describePlan.ts`: a `WORDS` table per ask class in `en` / `he` / `es`, `labelOf` for catalog labels, and no knowledge of any particular entity.

```ts
export interface RenderedAsk {
  /** The sentence the owner reads. Q-1 to Q-7. */
  question: string;
  /** Tappable values, already in the owner's language. Empty when not offerable. */
  options: Array<{ value: string; label: string }>;
}

export function describeAsk(
  ask: PlanAsk,
  options: { language?: string; enumLabels?: Record<string, Record<string, string>> }
): RenderedAsk;
```

How it carries each thing:

| Thing | How |
|---|---|
| The problem class | `ask.descriptor.askClass` selects the sentence template from `WORDS`. One template per class per language, so AC-2's parity test can enumerate them. |
| What it is about | `CATALOG.entities[entity].labels` and `fields[field].labels` in the owner's language. Never a raw key (Q-6). |
| The owner's own word | `saidWord`, quoted verbatim into the sentence (Q-3). It came from their message, so it is already in their language. |
| The offered values | `offerable`, each resolved through the **existing** `valueLabel` helper in `describePlan.ts`, which already does "the business's own word, then the catalog's, then the raw token" and already resolves `$semantic` terms to the values they stand for. I will export it rather than write a second one: one implementation of "what does this value read as". |
| The language | Passed in by the route, which has it. Nothing in the validator sees a language. |
| The dead end | `exhausted: true` selects the handoff sentence, which names the page from the entity's plural label and carries no route, URL or component name (SA-R-14). It is a statement, so the route does **not** store it as `pendingQuestion`. |

Illustrative copy, for SA and QA to read and QA to re-read against the real output (exact wording is mine to write, AC-6 is QA's to judge):

> You do not have an "archived" state for invoices. Which of your invoice states did you mean?

> אין לך מצב "בארכיון" לחשבוניות. לאיזה ממצבי החשבונית התכוונת?

> Did you mean only the unpaid ones, or all of them?

> I am not sure which year you meant. Is it this year?

> Which invoice do you mean?

> I cannot settle that one from here. The Invoices page has it.

---

## 4. What the probes found (measured today)

SA-R-10 asked for one scenario to be run before the F-2 check was written, and recorded here. I ran four, through `npm run eval:chat` and through the planner directly, always with `--user=b509258d-0f79-43df-9ac0-0942086b0b58`. All four confirm the cycle and three of them change its shape.

**Harness probe** (`--no-cache --filter=ambiguous-`):

```
✗ ambiguous-update      11686 tok            expected a clarifying question, but a plan was produced
✓ ambiguous-pronoun     11688 tok
✗ ambiguous-them        11962 tok  1 repair  expected a clarifying question, but a plan was produced
```

```
✗ filter-on-impossible-status  11909 tok  1 repair   expected a clarifying question, but a plan was produced
```

Then the plans themselves, planned directly with `skipCache`:

**1. `filter-on-impossible-status` ("show me invoices that are archived").** Attempt 0 emitted `status eq "archived"` and was refused by `validateLiteralAgainstEnum` with the message that lists the seven legal values and offers `{"$semantic":"unpaid"}`. The repair did not take either option. It emitted **seven `neq` predicates, one per legal value**, with the sentence "You have {s1.count} archived invoices." Nothing objects: every value is legal, `validateSemanticTermNotBypassed` skips `neq` by design and by a documented measurement, and no cue word was said, so `validateAskedGroupingNotDropped` is silent. The plan is valid, matches nothing by construction, and prints "You have 0 archived invoices" as if the archive were empty.

This matters more than any other finding in this document. **SA-R-3's two value forms, literal and `{"$semantic":…}`, are necessary but not sufficient: a check that covers only `eq`/`in` would not fix the flagship scenario.** The rule has to be about the field, not the predicate: if a step constrains field F by **any** operator and nothing in the haystack grounds any of F's values, labels, terms or cues, then nothing in the sentence grounds that filter at all.

**2. `ambiguous-update` ("update it").** No repair, one step, valid:

```json
{ "op": "mutate", "entity": "business_profile", "action": "set_availability",
  "data": { "day": "monday", "start": { "$date": "2026-12-12T09:00:00Z" },
                              "end":   { "$date": "2026-12-12T17:00:00Z" } } }
```

Monday, nine to five, invented entirely. Two holes, both small and both deterministic: there is no check that a write's **subject** is identified, and `validateNamedDateHasDigits` never fires because `containsCalendarDate` tests `isIsoCalendarDate`, which requires exactly `YYYY-MM-DD` and therefore does not recognise `2026-12-12T09:00:00Z`. The invented-date guard can be stepped around by emitting a timestamp.

**3. `ambiguous-them` ("send them a reminder").** Attempt 0 was refused for an action that does not exist (`bookings.remind`) and for a bypassed grouping. The repair produced a valid fan-out over `contacts where has_bookings = true`, with a subject and body the model wrote itself. The fan-out licence check does not fire, because the find **does** carry a filter. Nobody asked for "contacts with bookings". So the licence check as written tests whether a filter exists, not whether anyone asked for the one that is there.

**4. `between-two-dates` ("what did I invoice between January and March?").** `ok=false` after repairs: the turn dies and the owner gets "I didn't quite follow that". `ANCHOR_WORDS` has no month anchor and no year anchor, so a month-named range is **inexpressible** in the plan grammar without an absolute date, and `validateNamedDateHasDigits` refuses an absolute date when the message carries no digit. The grammar and the guard contradict each other for this sentence. See [Contradictions](#5-contradictions-i-found).

**Catalog inventory**, computed from `CATALOG` rather than counted by hand, because the offering rule depends on it:

| Measure | Value |
|---|---|
| Fields declaring `enumValues` | **33** (SA-R-5 says 36) |
| Of those, carrying an `enumLabels` block | **21** (matches SA-R-5) |
| Fields whose labels are incomplete in `he` or `es` | **none**: every labelled field labels all of its values in all three languages |
| Fields with no labels at all | 12: the eight `currency` lists, `plan_subscriptions.status`, `insights.category`, `insights.severity`, `insights.status` |
| Fields declaring `semanticTerms` | **8** (corrected by SA-W-11; my enumeration missed `contacts.stage`, which is also the only `enumSource` field, so it is the one field where both mechanisms meet and the one most worth a test): `invoices.status`, `installments.status`, `bookings.status`, `tasks.status`, `proposals.status`, `insights.severity`, `insights.status`, `contacts.stage` |
| Fields declaring `semanticTermCues` | **1** (corrected by SA-W-11): `invoices.status`, for `unpaid`. So F-3's blast radius is one field, not two |
| Fields declaring `enumSource` | **1**: `contacts.stage` to `crm_pipeline_stages.stage_key`, `scopedToUser: true` (confirms SA-R-6) |
| Offerable at the 5 threshold and fully labelled | `bookings.status` (4), `tasks.status` (4), `tasks.priority` (4), `installments.status` (4), `refunds.status` (4), `transactions.status` (4), `services.status` (3), and others |
| Above the threshold | `invoices.status` (7), `proposals.status` (9), `activities.activity_type` (18), `sections.block_type` (13) |

So Q-A's consequence holds exactly as SA described it: the flagship archived case asks **without** listing, because `invoices.status` has seven values, and `bookings.status` is the four-value field that tests the offering side.

---

## 5. Contradictions I found

Stated rather than resolved, per the instruction.

**C-I. The brief's second harness defect is misdiagnosed, and the real one is worse for this cycle.** Brief §5.B.2 says `--no-cache` does not fully bypass the plan cache, on the evidence that 6 scenarios reported zero tokens. It is not the cache. `run-eval.ts` has two modes: a single utterance goes straight to the planner with `skipCache`, and a `turns` scenario posts at the route. `runConversation` builds its result from `const base = { promptTokens: 0, repaired: false, durationMs: 0 }` and **never updates `promptTokens`**, so every conversation scenario reports zero tokens whether or not a model was called. There are exactly **6 conversation scenarios** in `scenarios.json`, and the summary line counts `avgTokens === 0` as "served from the plan cache". The 6 are the conversations.

There is still a real exposure underneath, and it is narrower: the route deliberately never sets `skipCache` ("Never set by the route", `Planner.ts:94-105`), and a conversation's **first** turn has no context, so `contextual` is false and the plan cache may genuinely serve it. Turn two onward is contextual and bypasses the cache by construction. Two of my six targets are conversations. Handling is in the [measurement plan](#15-measurement-plan): make the harness report real tokens for conversation turns, and read the cache's own entry count for the fixture account before each run, so "cache-served" is a fact rather than an inference from a zero.

**C-II. `between-two-dates` is not a slice-2 failure.** Brief §5.B.1 classifies it under "other slice-2 families (invented absolute date + bad `$date` anchor = the date family)". Measured today it is `ok=false`, and the cause is that the plan grammar cannot express a month-named range at all: `ANCHOR_WORDS` holds `today`, `start_of_month`, the seven weekdays and nothing else. Asking does not fix it either, because the scenario expects a plan about invoices, so a clarification fails it just as a dead turn does. What this cycle can honestly do for it is turn the dead end into a question, which is decision 3 and a real improvement for the owner, while the scenario stays red. The fix that makes it green is a month or year anchor in `dates.ts`, which is a date-grammar change and, in my reading, a different slice. **SA to rule** (open question Q-1 below).

**C-III. Three of the six targets do not want a question.** `carry-over-filter-not-inherited` (turn three), `figure-is-not-a-filter-value` (turn two) and `between-two-dates` all expect a **correct plan**. A clarification fails them. That is not a problem with the mechanism: the new checks push a problem **before** the ask is ever considered, the repair loop gets two rounds with that problem named, and only an unrepaired problem becomes a question. So the checks do double duty and the ask is the fallback. It does mean the headline claim for this cycle cannot be "six scenarios turn into questions", and the per-scenario table in [section 13](#13-the-six-target-scenarios) says which outcome each one needs.

**C-IV. `saidIt` cannot match a multi-word label, and the miss direction is a false ask.** `saidIt` normalises the needle and then tests whole utterance tokens with `token.startsWith(needle)`. For a needle of two words ("partially paid", "no-show" after punctuation stripping, "ממתין לתשלום") no single token can ever start with it, so the match always fails. Because these checks fire **when** a value is not said, a failed match produces a question about a word the owner used. Today the exposure is the seven fields with declared terms; widening F-2 to all 33 would multiply it, and SA-W-11 puts a number on it: **142 label strings across the three languages contain a space after normalisation**, every one of them an owner naming their own status in their own words. The fix is to extend `saidIt` itself to handle a multi-token needle as a phrase, failing permissive, rather than adding a second matcher (SA-R-1 forbids a second matcher). It changes behaviour for the two existing callers, strictly in the direction of fewer problems, which is the direction SA-R-12b mandates. Listed for QA as a behaviour change.

**C-V. F-4's problem message cannot be prefix-matched.** `SOFT_PROBLEMS` and `ASK_INSTEAD_PROBLEMS` are prefix lists, and `validateNoFabricatedThreshold` opens its message with `${entity}.${field} is filtered against…`, which is dynamic. To put F-4 in both lists its message needs a stable leading clause. I will prepend one and keep the existing instruction text verbatim after it. This is a repair instruction, not an incident comment, so AC-20 is not engaged, but it is a change to what the model is told and SA should see it.

**C-VI. "update it" reached a settings write.** The plan the probe produced was `business_profile.set_availability`, which is availability configuration. Decision D-4 puts settings permanently in the UI. I am not touching the catalog in this cycle, and the F-5 check stops this particular plan for a different reason, but a chat that can write availability is in tension with D-4 and somebody should decide whether that action belongs in the catalog at all. Noted, not actioned.

**C-VII. Two small count corrections.** `scenarios.json` holds 90 scenarios (SA-R-9 is right, the brief's 81 is stale). `enumValues` sets number 33, not 36, and no labelled field is partially labelled, so SA-R-5's "3 lack `he` and 3 lack `es`" does not reproduce on my reading. Neither changes any decision: the offering rule is enforced in code, so the exact counts only matter to the guard test, which computes them itself.

---

## 6. Decision on SA-R-6

**Decision: thread the already-loaded labels into the check as an optional argument. Do not scope the field out.**

Stated plainly, with the reason:

- The blast radius is one field, `contacts.stage`, as SA established. Scoping it out would be cheaper to build.
- But that one field is the subject of one of the six targets. `carry-over-filter-not-inherited` turn three inherits `stage = Customer` from a question two turns back, and a check that skips `enumSource` fields cannot see it. Scoping out costs a target.
- The read is already paid for. `Planner.ts:449` loads `renderUserVocabulary(request.userId, supabaseServer, entities)` on every planning turn, which queries exactly this table and then discards the rows into a prompt string. Adding `loadUserEnumLabels` to the same `Promise.all` is one more query on a table the turn already reads, concurrent with the others, so the latency ceiling (C-3) is not engaged.
- The validator does not become impure. It never reads a database; the labels arrive as an optional field on `GroundingRequest`, keyed by **source** (`crm_pipeline_stages.stage_key`) and not by field, because that is how `loadUserEnumLabels` keys them and its comment says why (SA-W-15). `validatePlan` stays synchronous, and every caller that has no labels (the eval, a saved plan, a tapped alternative) is unaffected, for the reason in the next bullet.

- The offering side stays closed. A value may be offered only when it has a label in the owner's language (SA-R-5), tested on `enumLabels[value][language]` directly rather than through `labelOf`, which falls back to English (SA-W-10). For `contacts.stage` the label is the business's own `stage_label`, so a small fully-labelled pipeline can be offered and a large one asks without listing. No new vocabulary, no cross-tenant exposure: `scopedToUser: true` and `loadUserEnumLabels` honours it, so §11's "never reveal a value from another business" is satisfied structurally (SA-R-15 reached the same conclusion).

**Corrected per SA-W-5: "fewer grounding candidates" fails STRICT, not permissive, and the rule is a skip.** These checks fire when *nothing* grounds a value, so removing grounding candidates produces *more* questions. `loadUserEnumLabels` returns `{}` on any failure by design, so a single transient read error would otherwise turn every `contacts.stage` filter into a question. The rule, stated in the code and not only here: **a field whose grounding vocabulary is unavailable is skipped entirely, never asked about.** Concretely, an `enumSource` field with no labels threaded in for its source is passed over by the F-2 check. That is the real permissive direction and it is what SA-R-12b mandates. The behaviour the §14 test table pins was already the correct one; only my stated reasoning was wrong.

What I am **not** doing: making `validatePlan` async, giving it a Supabase client, or adding a second DB read on the ask path. If SA prefers the cheaper option, the change is one `continue` on `field.enumSource` plus a named deferral, and `carry-over-filter-not-inherited` turn three leaves the cycle with it.

---

## 7. Which problem classes get a question

**Eight** ask classes as shipped, carried by nine prefixes (corrected 2026-12-10, QA item 5: this read "five ask classes, carried by seven prefixes", which was true of the pre-rebuild design. The rebuild split `unknown_filter_word`, `impossible_filter` and `inherited_filter` out of the single `ungrounded_filter_value` check it deleted. `ConversationMemory.ts`'s `MAX_ASKED` comment and §3.1's code block still say five and are Dev's to correct.) The two lists are **derived from one table** so that SA-R-2's "a new class must be in both lists" cannot be got wrong, and so that a class can never be soft without also being askable (which would ship the very plan it objects to):

```ts
// askDescriptor.ts — one table, seven entries
export const ASK_CLASS_PREFIXES: ReadonlyArray<{ askClass: AskClass; prefix: string }> = [...];

// validatePlan.ts
const SOFT_PROBLEMS = [
  'answer.text is required.',       // existing, with its comment
  'answer.text cites no step.',     // existing, with its comment
  ...askClassPrefixes(),            // every askable class is soft, by construction
];
const ASK_INSTEAD_PROBLEMS = askClassPrefixes();
```

`'a grouping was asked for and dropped.'` and `'a declared grouping was bypassed.'` keep their exact strings and their comments; they arrive in `SOFT_PROBLEMS` through the table instead of as literals. Neither is removed from the soft set (SA-R-2's warning). The comment block **inside** the array literal, which records the 69%-to-81%-and-293-to-262 measurement and the `status neq "paid"` incident, stays verbatim and stays anchored to the entry it is about: per SA's constraint 3, it moves to sit above the spread it now describes, with one added line saying where those two entries come from, and nothing else in it is reworded.

**The prefixes (SA-W-1).** Each is unique, stable, and matches the message its own check pushes. Four of the seven need a leading clause added, because the message they belong to opens dynamically:

| Prefix | Class | Head today |
|---|---|---|
| `a declared grouping was bypassed.` | `ungrounded_filter_value` | already stable, unchanged |
| `nothing in the request grounds this filter.` | `ungrounded_filter_value` | new message (T6, T7) |
| `a grouping was asked for and dropped.` | `dropped_grouping` | already stable, unchanged |
| `a date was worked out rather than read.` | `invented_date` | **new clause**, prepended to a message that opens `steps[${index}]:` |
| `a figure nobody gave was used as a filter.` | `invented_figure` | **new clause**, prepended to a message that opens `${entity}.${field}` |
| `steps: this fans out over EVERY` | `unidentified_subject` | already stable; **not reworded**, per SA-W-1 |
| `nobody said who to act on.` | `unidentified_subject` | new message for the widened licence (T11) |

`steps[` is never used as a prefix. SA-W-1 is right that it heads about forty unrelated problems through `path = steps[${index}]`, and using it would make every structural problem soft and askable. In each of the two prepended cases the existing instruction text follows the new clause verbatim.

| Ask class | Family | The owner-facing question, in shape | Offers values? | New or existing |
|---|---|---|---|---|
| `ungrounded_filter_value` | F-2 | "You do not have a *«their word»* state for *«entity»*. Which of your *«field label»* values did you mean?" When no word of theirs is identifiable: "Which *«field label»* did you mean?" | Yes, when the field has 5 or fewer values and every one of them is labelled in the owner's language. The flagship `invoices.status` case has 7, so it asks without listing. | The prefix `'a declared grouping was bypassed.'` is the existing single member of `ASK_INSTEAD_PROBLEMS` and keeps its channel and its sentence. The **new** prefix `'nothing in the request grounds this filter.'` carries the wider, per-field, any-operator case the probe found, and is new in both lists. |
| `dropped_grouping` | F-3 | "Did you mean only the *«term, resolved to its values' labels»* ones, or all of them?" | No. The question is between a grouping and everything, not among values. | Existing problem, existing check (`validateAskedGroupingNotDropped`), existing `SOFT_PROBLEMS` member. **Added** to `ASK_INSTEAD_PROBLEMS`. The shipping-behaviour change Q-C ruled on. Its blast radius is **one** field: `invoices.status` is the only field in the catalog declaring `semanticTermCues` (SA-W-11 corrects my §4 count of two). |
| `invented_date` | F-1 | "I am not sure which year you meant. Is it this year?" / "Which day did you mean?" | No. | Existing check (`validateNamedDateHasDigits`), today **fatal**. Becomes soft and askable. Its detector is also widened: `containsCalendarDate` learns to see an ISO datetime, which is how `ambiguous-update` ships an invented Monday today. |
| `invented_figure` | F-4 | "I do not have a figure for that. What *«field label»* should I use?" | No. | Existing check (`validateNoFabricatedThreshold`), today fatal, message gains a stable prefix (C-V). **Extended** to the cross-turn case: a figure that appears in `context.lastAnswer` and is then used as a filter value is ours, not theirs. That extension is what `figure-is-not-a-filter-value` needs. |
| `unidentified_subject` | F-5 | "Who should I send it to?" | No. Offering rows would need a database read, and `resolveWrites` already does that properly one layer down. | The existing fan-out licence (today **fatal**) joins this class unreworded, and a **new** message carries the widened test: the recipient filter must be one somebody asked for, not merely present. **Scoped down per SA-W-8:** the two write-target branches I originally planned are dropped, see below. |

**What F-5 is, after SA-W-8.** It is the fan-out recipient set and nothing else. The two branches I had planned are both dead or duplicative, and SA is right on both:

- *A mutate with no target* is already a hard problem in `validateStep` whenever `action.needsTarget !== false`, and a plan carrying that plus a new soft class fails `problems.every(isSoftProblem)` and stays fatal. The branch would never produce an ask.
- *A `target.find` whose values are ungrounded* is already asked one layer down: `resolveWrites` resolves the description and `PendingChoiceStore` asks "which one" with real candidates. Two mechanisms asking the same question is worse than either, so this stays where it is.
- **`ambiguous-update` is therefore fixed by T9, the datetime widening, not by F-5.** Its action is `business_profile.set_availability`, which declares no target requirement, so the live defect in that plan is the invented Monday 09:00 to 17:00 that `containsCalendarDate` cannot see. One mechanism, named, as SA-W-8 required.

**Three behaviour changes, not one** (corrected per SA-W-9; SA-C-1's fourth was withdrawn by the rebuild — "any invoices past their due date?" with `status neq "paid"` is silent again, and `filter-value-grounding.test.ts` pins the original utterance to keep it that way):

1. **`dropped_grouping` begins asking where it used to ship.** Q-C's single entry. One field: `invoices.status`.
2. **The fan-out licence begins asking where it used to ship.** Today it fires only on an **empty** filter (`where.length === 0`), so `ambiguous-them`'s `contacts where has_bookings = true` is valid today and reaches an approval card. Widening the test to "did anyone ask for this filter" makes a previously-shipping turn ask. Its most likely false ask is a legitimate request whose filter is grounded in a **user** label rather than a catalog word, for example "send my customers a reminder" against a business whose own stage label is its own word; the consequence of that false ask is a question rather than a send, which is why it is acceptable. Listed for QA.
3. **Three fatal classes become questions** (`invented_date`, `invented_figure`, the fan-out licence's empty-filter case). Approved under Q-2, on three conditions now built into the tasks: the exhausted path never ships a write (T12, pinned by a named guard in T17), `authorisesEveryone` is untouched (T11), and QA is told (§13 and the QA report note).

**When the ask happens — corrected 2026-12-10 (QA bug 8, SA-D-3).** This section previously stated, as a positive claim, "the ask is still after two repairs (`Planner.ts:860`), per SA-R-8 and SA-W-17". **That is false as shipped**, and it was the most misleading line in this document for anyone reading it at the gate. What the code does:

- `NO_REPAIR_ASK_CLASSES` (`unknown_filter_word`, `unidentified_subject`) asks at **attempt 0**, before the repair branch. That is what closes the drop-the-filter evasion structurally and what removes ~3.5 s from a flagship turn.
- `repeatedAsk` sits **above** `if (attempt < 2)`, so any other class whose problem survives the first repair asks at **attempt 1**, not after two.
- Consequence for `validateSemanticTermNotBypassed`, which predates this cycle: it loses its second escape round, so it asks **one round earlier and strictly more often** than before. Its message and detection logic are byte-identical (QA verified in the diff); only the timing moved.

Ask-turn latency is still measured separately, and the measured p50 per call fell from 2,272 ms to 2,043 ms while p95 rose from 3,871 ms to 4,518 ms.

---

## 8. The offering rule and the one constant

Q-A as settled: **5**, one constant for all families.

```ts
// askDescriptor.ts
/**
 * How many values a question may offer.
 *
 * Pinned to `MAX_CANDIDATES` by a guard test, and the reason is a closed
 * vocabulary rather than taste: the chip path's reply parser understands exactly
 * five ordinal positions (PendingChoiceStore.ts, "first" to "fifth" in three
 * languages), so a sixth chip would be unpickable by ordinal.
 */
export const MAX_OFFERED_VALUES = 5;
```

It lives beside the ask descriptor, not in `resolveTarget.ts`, which is about rows. The guard imports `MAX_CANDIDATES` from `resolveTarget.ts` (which I will export; it is currently module-private) and asserts equality, with the ordinal list named as the reason.

A value is offered only when **all** of these hold (SA-R-5):

1. the field declares `enumValues`, or `enumSource` labels were threaded in for it;
2. the count is at most `MAX_OFFERED_VALUES`;
3. **every** offered value resolves to a label in the owner's language. A field whose values are not fully labelled asks without enumerating.

Rule 3 is what keeps `plan_subscriptions.status`, `insights.severity`, `insights.status`, `insights.category` and the eight currency lists out of a Hebrew sentence. AC-2's parity test enforces it over the whole catalog so a future enum cannot ship offerable-but-unlabelled.

---

## 9. Never the same question twice

Decision 8, and SA-R-13's four warnings built into the steps.

- `ConversationContext` gains `asked?: string[]`, holding **ask-class keys** from `askKey(descriptor)`, never a sentence. Modelled on `preferences` (`:115-122`, "Choices the user has made, so the same question is asked once"), which is the same intent and the same shape.
- `ConversationMemory.save()` rebuilds a `trimmed` object field by field, so the new field is **added there** or it is silently dropped on every save and the cap never fires. It is step T15 and it is the step most likely to be forgotten.
- The turn-chain boundary is `STALE_AFTER_MINUTES = 30`, which already expires the whole context. No new expiry, no new definition.
- `pendingQuestion` stays the owner-facing sentence, because `renderContextForPrompt` feeds it to the model as "You asked the user: …". The key is a second, parallel field: the sentence is for the model and the owner, the key is for the cap. The keys are **not** rendered into the prompt.
- `PendingChoiceStore.MAX_ATTEMPTS` is a different flow and is not touched (C-4).
- Capped at a handful of keys (`MAX_ASKED`), like everything else in that file.
- When every ask the turn could raise is already in `asked`, the planner returns `exhausted: true` and the renderer produces the page sentence. The route does **not** store that sentence as `pendingQuestion`: it is a statement, and storing it would make the owner's next message read as an answer to it.
- **The exhausted path never ships a write** (Q-2 condition 1). With the ask prefixes in `SOFT_PROBLEMS`, the fall-through at `Planner.ts:942` would otherwise ship the plan whenever the ask branch declined to return, and for a fan-out that is the one outcome this cycle must not produce. So an exhausted ask returns the handoff and discards the plan, and a guard asserts it by name.
- **`asked` is cleared where `pendingQuestion` is cleared** (SA-W-7). `remember` spreads `...context` first, so the field would otherwise outlive its chain by up to 30 minutes and hand the owner a dead end in place of a legitimate question. The answer path already clears `pendingQuestion` (`route.ts:2009`); `asked` is cleared in the same object, for the same reason, and nothing is cleared on a turn that produced no answer, so the loop decision 8 forbids stays closed.

---

## 10. The panel

SA-R-7 is right about the working tree: `ChatCommandPanel.tsx` renders `result.clarification` as a plain `{ type: 'ai' }` message, and chips exist only for `msg.alternatives` and `msg.choice.options`. So the panel is in the diff, additively:

- `ChatV4Response` gains one optional field, `clarificationOptions?: Array<{ value: string; label: string }>`. Nothing existing changes shape.
- `ChatMessage['type']` gains `'clarification'`. When options are present the message renders through the **existing** `UnderstoodMessage` component, which already takes `text`, `chips`, `isHebrew` and `onPick` and is already used for both other chip flows. No new component, no second chip style.
- With no options, the existing plain-text path is kept exactly as it is. QA must re-check that path as well as the new one.
- A tapped chip calls `sendDirect(label)`, sending the **owner-facing label** as an ordinary message. Three things fall out of that for free: the transcript stays in the owner's language (Q-2); the reply arrives with `pendingQuestion` in context, which `renderContextForPrompt` already turns into "their message is almost certainly the ANSWER", so AC-12 needs no new machinery; and the label is now in the haystack, so the grounding check passes on the next turn by the same rule that failed on this one. Sending the storage token instead would put an English key in a Hebrew transcript.

---

## 11. Files to create / modify

| File | Action | Reason |
|---|---|---|
| `lib/business-os/bizql/planner/askDescriptor.ts` | create | The descriptor, `ASK_CLASSES`, the prefix table both problem lists derive from, `askKey`, `MAX_OFFERED_VALUES` (SA-R-4, SA-R-2, Q-A) |
| `lib/business-os/bizql/render/describeAsk.ts` | create | Where the sentence is built, from catalog labels, per language (SA-R-4, S1-R1) |
| `lib/business-os/bizql/planner/validatePlan.ts` | modify | `validatePlanWithAsks` + wrapper; the lists derived from one table; `saidIt` multi-token needles; the F-2 check; descriptors on F-1, F-3, F-4; the F-5 check; the fan-out test widened |
| `lib/business-os/bizql/render/describePlan.ts` | modify | Export `valueLabel` for reuse. No behaviour change |
| `lib/business-os/bizql/planner/Planner.ts` | modify | Use the new entry point; build `GroundingRequest`; load the user's enum labels in the existing `Promise.all`; pick an ask, skipping already-asked keys; return `ask`; keep logging the raw problem |
| `lib/business-os/bizql/memory/ConversationMemory.ts` | modify | `asked?: string[]` + the `save()` whitelist + cap (SA-R-13) |
| `lib/business-os/bizql/dates.ts` | modify | `containsCalendarDate` learns ISO datetimes |
| `app/api/business-os/chat-v4/route.ts` | modify | Render the ask; `clarificationOptions`; store the sentence not the problem; record the ask key; dev-only suppressed plan; log the ask class |
| `components/business-os/ChatCommandPanel.tsx` | modify | One message type, existing chip component (SA-R-7) |
| `lib/business-os/bizql/mutate/resolveTarget.ts` | modify | Export `MAX_CANDIDATES` so the guard can pin against it. Nothing else |
| `tests/business-os-chat/run-eval.ts` | modify | Report real prompt tokens for conversation turns; print the plan on a failing single-turn attempt; compute the false-ask counts |
| `lib/business-os/bizql/__tests__/askSentenceHasNoJargon.guard.test.ts` | create | AC-1 |
| `lib/business-os/bizql/__tests__/everyAskClassHasASentence.guard.test.ts` | create | AC-2 and SA-R-5's extension |
| `lib/business-os/bizql/__tests__/filter-value-grounding.test.ts` | create | AC-8 F-2, AC-10 both directions, AC-13 |
| `lib/business-os/bizql/__tests__/write-subject-grounding.test.ts` | create | AC-8 F-5 |
| `lib/business-os/bizql/__tests__/ask-not-repeated.test.ts` | create | AC-21, plus the exhausted-write guard by name (Q-2 condition 1) and the `asked`-cleared regression (SA-W-7) |
| `lib/business-os/bizql/__tests__/askClassPrefixes.guard.test.ts` | create | SA-W-2: every declared prefix is reachable, and no declared prefix softens a problem that must stay fatal |
| `lib/business-os/bizql/__tests__/semantic-bypass.test.ts` | modify | Existing F-2/F-3 expectations, extended for `$semantic`, `neq` chains and multi-word labels |
| `lib/business-os/bizql/__tests__/named-date-digits.test.ts` | modify | The datetime widening |
| `app/api/business-os/chat-v4/__tests__/clarification-never-leaks.test.ts` | create | AC-3, AC-22 |

---

## 12. Task list

Each task is small enough to verify on its own, and names the file, the function and what it satisfies. Order matters: types first, then checks, then the sentence, then the surface, then the guards. **Per SA's condition 5, T5 lands before T6** (T6's grounding candidates are mostly labels, and 142 label strings cannot match until T5 is in), and **T4 lands after the prefix decision**, which SA-W-1 settled and §7 now records.

- [x] ✅ **T1 — Record the probe results (SA-R-10).** Done before planning; results in [section 4](#4-what-the-probes-found-measured-today). No code.
- [x] ✅ **T2 — `askDescriptor.ts`.** `ASK_CLASSES`, `AskClass`, `AskDescriptor`, `PlanAsk` (with `suppressedSteps`, SA-W-3), `askKey()`, the seven-entry `ASK_CLASS_PREFIXES` table from §7 with `askClassPrefixes()` and `askClassFor(problem)`, `MAX_OFFERED_VALUES`, and `offerableValues(field, language, userEnumLabels)` which tests `enumLabels[value][language]` **directly** rather than through `labelOf`, so an English fallback cannot satisfy SA-R-5 (SA-W-10). The `userEnumLabels` doc comment states the key shape, `${source.table}.${source.valueColumn}` (SA-W-15). No `any` (rule 6). *(SA-R-4, Q-A, SA-R-5, SA-W-3, SA-W-10, SA-W-15)*
- [x] ✅ **T3 — `validatePlan.ts`: the additive entry point.** `GroundingRequest`; `validatePlanWithAsks(plan, request?)`; `validatePlan(plan, userMessage?)` reduced to a wrapper over it. Every check keeps its `problems.push` style; those that can ask gain an `asks` sink parameter. All four existing callers untouched and compiling. *(SA-R-4)*
- [x] ✅ **T4 — `validatePlan.ts`: the two lists from one table.** `SOFT_PROBLEMS = [...two sentence entries, ...askClassPrefixes()]`, `ASK_INSTEAD_PROBLEMS = askClassPrefixes()`. The in-array comment block keeps its text verbatim and stays anchored to the entries it describes (SA's constraint 3). `'a grouping was asked for and dropped.'` stays soft. **After** the prefix decision in §7. *(SA-R-2, Q-C, AC-20, SA-W-1)*
- [x] ✅ **T5 — `validatePlan.ts`: `saidIt` handles a multi-token needle, and Hebrew inflection.** (Round two added the script-aware branch and rebuilt the phrase arm token-wise; see §20.4.) Original: **a multi-token needle.** Phrase containment for a needle of two or more tokens; the single-token path byte-identical to today, so the `paid` / `unpaid` case at `semantic-bypass.test.ts:79` is untouched; permissive-only, so it can add a match and never remove one. One matcher, extended, with a comment recording the 142 label strings. **Before T6.** *(C-IV, Q-3, SA-R-1, SA-R-12b)*
- [x] ✅ **T6 — REBUILT in round two. `validateUnknownEnumWord` + `validateInheritedFilterRestated`; see §20.** The original scope is kept below for the record, because the premise it describes is the thing two reviews measured and rejected. Original: **`validatePlan.ts`: the F-2 check, `validateFilterValueIsGrounded`.** Per step, per **field**, whatever the operator. **Scope (SA-W-4): only fields declaring `enumValues` or `enumSource`**, stated in the code; a filter on a date, a money column, an email or a reference field has no vocabulary to ground against, so it is out of scope for this cycle and is passed over rather than asked about. Grounding candidates: the field's `enumValues`, its `enumLabels` in every language the catalog carries, its `semanticTerms` keys, its `semanticTermCues`, and the business's own labels when threaded in. **An `enumSource` field with no labels threaded in is skipped, never asked about (SA-W-5).** When nothing in the haystack is `saidIt`, push `'nothing in the request grounds this filter.'`, whose text names both legal moves **including `clarification`**, copying the fan-out licence's own shape (Q-5a), plus a descriptor carrying the owner's unmatched word where one is identifiable. Covers literals, `{"$semantic":…}` and the measured `neq` chain. Lands beside `validateSemanticTermNotBypassed`, which keeps its comment, its scope and its behaviour. *(SA-R-1, SA-R-3, SA-W-4, SA-W-5, Q-5, AC-7, AC-8, AC-10)*
- [x] ✅ **T7 — `validatePlan.ts`: the impossible-filter case.** (Round two: its own class and prefix, `impossible_filter`, so the ask key cannot collide with another family's.) `neq` predicates on one enum field covering every legal value can match nothing, whatever the message says. **Reads the top-level conjunction only, never `flattenWhere` (SA-W-6)**, because `flattenWhere` discards the connective and `neq` over every value is contradictory under AND but matches everything under OR, and a false positive here reaches `SavedPlanStore`, `saved-plans/route.ts` and `applyAlternative`, which reject on `length > 0` rather than on softness. Comment says so. Pushes the F-2 class. *(the measured `filter-on-impossible-status` mechanism, SA-W-6, AC-7)*
- [x] ✅ **T8 — F-3 gains a descriptor.** `validateAskedGroupingNotDropped` pushes a descriptor beside its existing problem. The check itself does not change. Blast radius one field (SA-W-11). *(Q-C, AC-9)*
- [x] ✅ **T9 — F-1: the detector widening, the stable clause and the descriptor.** `containsCalendarDate` in `dates.ts` also recognises an ISO datetime; `validateNamedDateHasDigits`'s message gains the leading clause `a date was worked out rather than read.` with its existing text verbatim after it, **because `steps[` can never be a prefix (SA-W-1)**; pushes a descriptor. The other caller, `PlanCache:316`, gets the widening too, which is correct there (a plan naming an instant is equally date-bound). This is the mechanism that fixes `ambiguous-update` (SA-W-8). *(SA-W-1, SA-W-8, AC-8 F-1)*
- [x] ✅ **T10 — F-4: stable clause, descriptor, and the cross-turn figure.** Prepend `a figure nobody gave was used as a filter.` to `validateNoFabricatedThreshold`'s message, keeping the instruction verbatim; push a descriptor; extend the rule so a numeric filter value that appears in `request.lastAnswer` and nowhere in the owner's own words is treated as invented. *(C-V, SA-W-1, `figure-is-not-a-filter-value`, AC-8 F-4)*
- [x] ✅ **T11 — F-5: the fan-out recipient set only (scoped down per SA-W-8).** The source step's filter must be one somebody asked for, not merely present: if the `over` step carries predicates and neither `authorisesEveryone(message)` nor any of those predicates is grounded in the haystack (its field label, or its value through the same candidate set as T6), push `nobody said who to act on.` plus a descriptor. The existing empty-filter licence message is **unchanged** and simply becomes askable. `authorisesEveryone` is **not touched** (Q-2 condition 2, SA-W-13). The two write-target branches are dropped: one is already hard in `validateStep`, the other is already asked by `resolveWrites` and `PendingChoiceStore`. *(`ambiguous-them`, SA-W-8, SA-W-9, AC-8 F-5)*
- [x] ✅ **T12 — `Planner.ts`: choose the ask.** Call `validatePlanWithAsks` at `:811` and `:312`; build `GroundingRequest` from `request.message`, `context.pendingQuestion`, the **immediately** previous turn's utterance and `context.lastAnswer`, with a comment recording SA-W-12 (the values we offered re-enter the haystack through `pendingQuestion`, bounded and deliberate, not a bug); add `loadUserEnumLabels` to the existing `Promise.all` at `:449`; in the ask branch pick the first descriptor whose `askKey` is not in `context.asked`, else `exhausted: true`; carry the suppressed steps on `PlanAsk` (SA-W-3); **when exhausted and the plan writes, return the handoff and discard the plan** so the `:942` fall-through cannot ship it (Q-2 condition 1); return `ask?: PlanAsk` on `PlanOutcome`; keep the existing `logger.warn` of the raw problems and add the ask class. The model's own `clarification` path at `:745` is untouched. *(S1-R1, AC-4, SA-R-13, SA-W-3, SA-W-12, §11 Observability)*
- [x] ✅ **T13 — `render/describeAsk.ts`.** `WORDS` per ask class in `en`/`he`/`es`; entity and field names from catalog labels; chip text through `valueLabel` (exported from `describePlan.ts` in the same task) while **offerability** is decided by T2's direct label test (SA-W-10); the exhausted handoff sentence naming the page with no path or URL. No status, entity or plugin name appears literally in this file. *(S1-R1, S1-R3, Q-1 to Q-7, SA-R-5, SA-R-14, SA-W-10)*
- [x] ✅ **T14 — `route.ts`: the ask branch.** On `outcome.ask`, call `loadUserEnumLabels` scoped to the one entity, render, return `{ success: true, clarification: rendered.question, clarificationOptions: rendered.options, debug }`; `remember` stores the rendered sentence as **both** the turn summary and `pendingQuestion`, never the problem string (SA-W-16: the summary is rendered into the next prompt too); no `pendingQuestion` when exhausted; `debug.suppressedPlan = outcome.ask.suppressedSteps` inside the existing `NODE_ENV === 'development'` block and **never** `debug.plan`, which the eval reads as the plan that shipped (SA-W-3); clear `asked` where the answer path clears `pendingQuestion` (SA-W-7); log `askClass` and the raw problem on the request logger with the correlation id. *(S1-R2, S1-R4, S1-R5, AC-3, AC-22, Q-B, SA-W-3, SA-W-7, SA-W-16)*
- [x] ✅ **T15 — `ConversationMemory.ts`: `asked`.** Field on `ConversationContext`, **added to the `trimmed` object in `save()`**, capped, not rendered into the prompt. *(SA-R-13.1)*
- [x] ✅ **T16 — `ChatCommandPanel.tsx`.** `clarificationOptions` on the response type, `'clarification'` on the message union, render through the existing `UnderstoodMessage` when options exist and through the existing plain-text path when they do not, chip tap sends the label via `sendDirect`. *(SA-R-7, AC-11, AC-12, C-4)*
- [x] ✅ **T17 — Guards and unit tests.** As listed in the [test plan](#14-test-plan). Two of them are required by this review and are easy to lose: the **prefix reachability and non-overreach guard** (SA-W-2: every declared prefix is produced by some fixture plan, and no declared prefix is a prefix of a problem from a plan that must stay fatal), and the **exhausted-write guard** by name (Q-2 condition 1).
- [x] ✅ **T18 — Harness repairs.** Real prompt tokens for conversation turns; the plan printed on a failing single-turn attempt; the false-ask computation from the dev-only suppressed plan against the scenario's own `assertPlan`. *(C-I, Q-B, AC-15)*
- [ ] **T19 — Measure.** Cold run, token_usage queries, ask-turn latency split, the false-ask counts per family. Recorded in the QA report. **QA's, not Dev's** — the harness now computes and prints the counts, so the run is all that is left. *(AC-15, AC-16, AC-17, SA-R-8)*

### What the build changed against the plan

Four things came out differently once the code was written. None changes the shape of the cycle, and each is here rather than only in a commit message.

1. **`chooseAsk` lives in `askDescriptor.ts`, not in `Planner.ts`.** Decision 8's whole rule is six lines and pure, and importing `Planner` into a unit test drags in the provider factory, the config store, two catalog reads and an embedding store: the test would have been about the mocks. It sits beside the descriptor, has no dependencies, and `ask-not-repeated.test.ts` exercises it directly.
2. **`AskDescriptor` carries no `offerable` list.** Offerability depends on whether every value has a label in the owner's language, and the validator has no language. A value list on the descriptor would have given that decision two homes, so the renderer derives it from `entity` + `field` + the language it is handed. `term` was added instead, so `dropped_grouping` can be asked about the values its term stands for rather than about an English key.
3. **The exhausted path discards the plan for reads too, not only for writes.** Q-2's condition names writes, and the broader rule is simpler and strictly safer: if we could not establish what the owner meant and have already asked, shipping an answer we do not trust is the thing this cycle exists to stop. A source-level guard pins the ordering of the two returns, because the property is about control flow and reaching it through `plan()` would mean mocking five modules.
4. **The fan-out grounding test is wider than the read-side one, deliberately.** `has_bookings` is a derived boolean with no declared vocabulary, so T6's scope would never see it and `ambiguous-them` would stay broken. On this path a predicate counts as grounded if its field label, its value, or its declared vocabulary was said. The asymmetry is affordable exactly here: being wrong costs one question, and not asking costs a business emailing a group it never chose.

### Comment blocks the diff touches, for AC-20

Offered in §14 so SA's comment diff is cheap. Every one of these is an addition or a re-anchoring; **no existing sentence was removed or reworded.**

| File | Comment | What happened |
|---|---|---|
| `validatePlan.ts` | the `SOFT_PROBLEMS` in-array block (69%-to-81%, 293-to-262, `status neq "paid"`) | Text verbatim. One paragraph added saying the two entries it describes now arrive from the ask table, and why both lists derive from one place |
| `validatePlan.ts` | `ASK_INSTEAD_PROBLEMS`'s "WHY A THIRD CATEGORY" block | Untouched. The array value is now `askClassPrefixes()` |
| `validatePlan.ts` | `saidIt`'s "PREFIX, not substring" block | Untouched, and still describes the single-token path exactly. A new block above it explains the phrase path and the 142 labels |
| `validatePlan.ts` | the bypass check's "NOT `isGroundedIn`" block, and `validateAskedGroupingNotDropped`'s | Untouched. Both checks keep their scope and behaviour; each now also pushes a descriptor |
| `validatePlan.ts` | `validateNamedDateHasDigits`, `validateNoFabricatedThreshold` | Untouched. Each gains a block explaining its new leading clause, and the instruction text after the clause is verbatim |
| `validatePlan.ts` | the fan-out licence block and `authorisesEveryone`'s | Untouched. The licence message is unchanged; the widened case is a new message with its own block |
| `dates.ts` | `containsCalendarDate`'s block | Untouched. `pinsACalendarDay` is new, with the measured "update it" plan in its comment |
| `describePlan.ts` | `valueLabel`'s block | Two sentences added saying who else reads it and why there is one implementation |
| `ConversationMemory.ts` | `preferences`, `save`'s trimming | Untouched. `asked` is documented beside `preferences`, and its line in `save()` carries the whitelist warning |
| `route.ts` | the clarification branch's comment | Untouched, and still above the model's own clarification path, which is unchanged |

---

## 13. The six target scenarios

The definition of done, with what "fixed" means for each. Three want a question and three want a correct plan (C-III).

| # | Scenario | Today | What "fixed" looks like | Tasks |
|---|---|---|---|---|
| 1 | `filter-on-impossible-status` ("show me invoices that are archived") | Repairs into seven `neq` predicates covering every legal status, then answers "You have 0 archived invoices" | A **question on attempt 0, quoting their word**: "You do not have a status called \"archived\" for invoices. Which did you mean?" No list, because `invoices.status` has seven values. Nothing runs, no repair is spent, and the drop-the-filter evasion is unreachable because there is no attempt 2. Q-3 is now met on this path, which SA-C-5 recorded as a known gap before the rebuild | T6, T7, T13, T14, T16 |
| 2 | `ambiguous-update` ("update it") | A valid `business_profile.set_availability` writing an invented Monday 09:00 to 17:00, no repair | A **question** about the day it invented: "Which day did you mean?" The mechanism is **T9's datetime widening**, named per SA-W-8; F-5 does not fire on this plan and does not need to | T9, T13, T14 |
| 3 | `ambiguous-them` ("send them a reminder") | A valid fan-out over `contacts where has_bookings = true`, with a body the model wrote. **Ships today**, to an approval card, because the licence only fires on an empty filter | A **question**: "Who should I send it to?" The licence stops testing whether a filter exists and starts testing whether anyone asked for it. **This is a second shipping-behaviour change and QA must re-check it** (SA-W-9) | T11, T13, T14 |
| 4 | `figure-is-not-a-filter-value` (turn two: "which booking we have the $1000 revenue?") | Plans `where amount = 1000` and answers "bookings: 0" | A **correct plan**: the figure is recognised as one we printed, the problem is named in the repair round, and the model drops it. If two repairs do not fix it, a question is the fallback and the scenario stays red with that reason recorded | T10, T12 |
| 5 | `carry-over-filter-not-inherited` (turn three: "yael") | Inherits `stage = Customer` from turn one and reports a confident zero | A **correct plan**: the rebuilt `inherited_filter` check fires on four conditions (a question of ours was outstanding, the predicate is identical to one in the last answer's plan, nothing this turn restates the field, and the reply brought its own subject), the repair drops the filter, and the ask is the fallback. Turn two ("find a contact" must ask) is non-deterministic by the scenario's own note; because the harness stops at the first failing turn the scenario cannot be counted green, so QA verifies turn three directly | T6, T12, and the SA-R-6 decision |
| 6 | `between-two-dates` ("what did I invoice between January and March?") | `ok=false`: the turn dies | **Not fixable by this cycle's mechanism** (C-II). The grammar has no month anchor, so the plan cannot be expressed; the scenario expects a plan, so a question fails it too. What this cycle delivers is the dead end becoming a question instead of "I didn't quite follow that". The scenario stays red, with the reason recorded, unless SA scopes a date-anchor change | T9, T13, and open question Q-1 |

**SA's three gating disclosures, written in here 2026-12-10 (QA bug 8).** SA made these a condition of the measurement run, and they were missing from this section when the run was taken. They are facts about what the measurement does and does not cover, and anyone reading the result at the gate must read them first:

1. **Scenario 1's class is not closed language-neutrally.** `unknown_filter_word` fires when the model **transcribes** the owner's word, not when it **translates** it. Measured with the plan held fixed: `"תראה לי חשבוניות בארכיון"` with the literal `בארכיון` asks, but with the literal `archived` it is silent on the ask channel and falls back to the pre-rebuild hard refusal. The Spanish pair behaves identically (`archivada` asks, `archived` silent). Cross-script matching is forbidden and should stay forbidden, so this is a permanent limit of the mechanism, not a defect.
2. **Most of the false-ask figure is not this cycle's.** Four of the reviewers' seven sentences, and all five of the sentences named in [section 15](#15-measurement-plan), are questioned by `validateSemanticTermNotBypassed`, which predates this cycle and was already the sole member of the ask-instead list. QA verified in the diff that its message is byte-identical and its detection logic untouched. Those turns already end in a question in production today.
3. **But it is not neutral either.** Because `repeatedAsk` sits above `if (attempt < 2)`, that pre-existing check loses its second escape round and so asks **one round earlier and strictly more often** than before. Any report of the false-ask rate must say this rather than claiming only the wording changed.

**Expected: four green, not five** (corrected per SA-W-14; unchanged by the rebuild, which changes how scenario 1 is reached rather than whether). `carry-over-filter-not-inherited` cannot be claimed green at a stable rate, because `runConversation` stops at the first failing turn and that scenario's turn two is measured at about 1/2, so turn three is not even evaluated on a failing run. Its mechanism is still fixed and QA verifies turn three directly instead. Scenario 6 stays red with its reason recorded. So the honest claim is **four of nine**, which is one scenario outside the ±3 noise band: a signal, not a demonstration, which is exactly why the gate rests on what [section 15](#15-measurement-plan) names rather than on the eval line.

---

## 14. Test plan

CLAUDE.md requires a happy path and one failure path at minimum. `tests/jest-no-network.ts` is a `setupFiles` entry and refuses any non-loopback connection, so every unit test mocks its seam: `jest.mock('@/lib/supabaseServer', …)` for anything that reaches Supabase. `validatePlan` is pure and synchronous, which is why most of this is cheap (AC-13).

**Unit, per family (AC-8).** `lib/business-os/bizql/__tests__/filter-value-grounding.test.ts`:

| Case | Expectation |
|---|---|
| "show me invoices that are archived" + `status eq "cancelled"` | asks (happy path for F-2) |
| the same message + `{"$semantic":"unpaid"}` | asks (SA-R-3's form) |
| the same message + seven `neq` predicates | asks (the measured form, T7) |
| "show me cancelled invoices" + `status eq "cancelled"` | does **not** ask (AC-10, the direction that stops the check asking about everything) |
| "muéstrame facturas vencidas" + `status eq "overdue"` | does not ask: the label grounds it |
| "which invoices are partially paid" + `status eq "partially_paid"` | does not ask: multi-word label, which fails today (C-IV) |
| "חשבוניות שבאיחור" + `status eq "overdue"` | does not ask: one leading Hebrew particle, the existing `saidIt` behaviour |
| `contacts.stage` filtered to a stage whose own `stage_label` the owner used | does not ask, with labels threaded in (the SA-R-6 decision) |
| the same, with no labels threaded in | does not ask: fails permissive |
| `status neq "paid"` for "any invoices past their due date?" | unchanged: the existing measured-and-rejected case stays passing |

`write-subject-grounding.test.ts` mirrors it for F-5: "update it" asks; "mark invoice INV-00002 paid" does not; "send them a reminder" asks; "email all my contacts" does not (the existing `authorisesEveryone` licence); "remind the ones who have not paid" does not (the existing fan-out test stays green).

F-1 and F-4 extend the existing `named-date-digits.test.ts` and the threshold tests: an ISO datetime in a mutate's `data` is now seen; a figure from `lastAnswer` used as a filter value is now caught; a figure the owner typed is not.

**Guards (AC-1, AC-2).** `askSentenceHasNoJargon.guard.test.ts` renders every ask class in every supported language, over a representative descriptor per class drawn from the catalog, and asserts no `steps[`, no `BizQL`, no bare operator token (`eq`, `neq`, `in`, `is_null`, `is_not_null`), no raw entity or field key, no JSON punctuation, and no mixed-script sentence (a Hebrew question containing Latin letters fails, which is AC-5 machine-checked as far as it can be). `everyAskClassHasASentence.guard.test.ts` enumerates `ASK_CLASSES` and fails if any class has no template in any language, and separately walks the whole catalog asserting that no field is offerable-but-unlabelled under `isOfferable` (SA-R-5). A sixth class cannot ship without a sentence (S1-R3).

**Route (AC-3, AC-22).** `clarification-never-leaks.test.ts`, with Supabase and the planner mocked: a planner outcome carrying an ask produces a response whose `clarification` is the rendered sentence; what is saved as `pendingQuestion` is that sentence; the raw problem string appears nowhere in the saved context and nowhere in `renderContextForPrompt`'s output for it; `debug` and its suppressed plan are absent when `NODE_ENV` is not development.

**Repetition (AC-21).** `ask-not-repeated.test.ts`: a context already holding the ask key produces the exhausted handoff rather than the same question; a context holding a different key still asks; `save()` round-trips the field (the whitelist regression that SA-R-13.1 warns about); a reworded sentence with the same key still counts as asked.

**Constant (Q-A).** A guard asserting `MAX_OFFERED_VALUES === MAX_CANDIDATES`, with the ordinal vocabulary named in the comment.

**Comments (AC-20).** SA diffs them in review; I will also list every comment block the diff touches in the SA handover note, so the check is cheap rather than a re-read of 2,923 lines.

**Manual, QA (AC-6, AC-11, AC-12, AC-19).** QA reads the real sentence produced for every ask class in English and Hebrew and records them verbatim in the QA report; taps an offered value on a four-value field and confirms the turn completes without retyping; confirms the plain-text clarification path (no options) still renders; confirms RTL rendering; confirms nothing that answered correctly before now asks.

**No new E2E tool.** Playwright is not installed and adding one is a new pattern needing SA review.

---

## 15. Measurement plan

**Both harness defects are handled before any before-and-after is read.**

1. `--user=b509258d-0f79-43df-9ac0-0942086b0b58` on **every** run, and `npx tsx … seed-fixture.ts --check --user=<the same>` first. Omitting `--user` scored 65/6/19 against the correct run's 72/4/14; `pickUser()` ranks by contact count while the fixture seeds a different fixed account.
2. The 6 zero-token scenarios are the 6 **conversation** scenarios, not cache hits (C-I). Handling, in T18: `runConversation` sums the real `debug.promptTokens` per turn so the summary's "served from the plan cache" line stops counting conversations; and because the route deliberately never sets `skipCache`, QA also records the plan-cache entry count for the fixture account immediately before each run, so a genuine turn-one cache hit is a recorded fact rather than an inference. Any scenario that still reports zero tokens is excluded from the comparison **by name**, in both directions, because a scenario that never reached the model proves nothing about a planner change.
3. The fixture's third, lesser defect (no invoices, no "active" contacts) is settled **once, now**: the five data-starved scenarios (`add-task-echo-title-he`, `mark-invoice-paid-he`, `create-invoice-en`, `bulk-email-all-active-contacts`, `bulk-email-all-active-contacts-he`) are **excluded from the denominator** and reported separately, so the denominator cannot move between measurements. Extending the fixture is a better fix and is not this cycle's work.

**Commands.**

```bash
npx tsx --import ./scripts/env-preload.ts tests/business-os-chat/seed-fixture.ts --check --user=b509258d-0f79-43df-9ac0-0942086b0b58
npm run eval:chat -- --no-cache --runs=3 --user=b509258d-0f79-43df-9ac0-0942086b0b58
```

**Against the baseline** (brief §5.B.1, measured 2026-12-09): `pass 72 flaky 4 fail 14 of 90`, `attempts 222/270 (82%)`, `avg 11,129 prompt tokens`. The noise band is at least ±3 scenarios; a smaller difference is not a result. Flaky is reported separately. AC-17 cites the run's own reported count of 90, not the brief's stale 81 (SA-R-9).

**From `token_usage`** where `feature='business-os-chat'`, window cut at the run's start time because the eval writes into the same table, and **never grouped by `session_id`**: repairs per 100 plans, `(plans + repairs) / plans`, `percentile_disc` p50 and p95 of `latency_ms`, input tokens, cached share. Baseline: 80.4 repairs per 100 plans, 1.80 calls per turn, 1,780 / 2,896 ms, 11,930 tokens, 94.2% cached.

### 15.1 — What the measurement returned, 2026-12-10

The run: `npm run eval:chat -- --no-cache --runs=3 --user=b509258d-0f79-43df-9ac0-0942086b0b58`, cold, fixture verified present first, 22:34:52 to 22:58:41 UTC on 2026-12-09.

**Suite: `pass 70 flaky 8 fail 12 of 90`** against the baseline's `72 / 4 / 14`, with **`attempts 222/270 (82%)` in both runs — identical to the attempt.** Avg prompt tokens 11,129 → 12,011.

**Per-run `token_usage`, and the correction that matters most here.** The baseline window as first read conflated **two** runs: the invalidated first attempt (wrong `--user`) and the corrected baseline. Split at the 18:12 gap, the baseline and the after run issued **exactly 271 plans each**, so the denominators match:

| Window | Plans | Repairs | Repairs/100 | Calls/turn | p50 | p95 | Cost |
|---|---|---|---|---|---|---|---|
| A — invalidated, **same build as B** | 275 | 220 | 80.0 | 1.800 | 2,299 ms | 4,138 ms | $0.4867 |
| B — baseline, 72/4/14 | 271 | 203 | **74.9** | 1.749 | 2,272 ms | 3,871 ms | $0.4609 |
| C — after, 70/8/12 | 271 | 213 | **78.6** | 1.786 | 2,043 ms | 4,518 ms | $0.4781 |

**The repair rate did not fall. Read it as unmoved, not improved.** A and B ran the *same build* and differ by 5.1 points, so this metric's run-to-run spread on identical code is at least that, and B→C's 3.7 points sits inside it. (Caveat on using A as the noise estimate: it ran against a different account's data, which can itself move the rate, so 5.1 is an indication rather than a clean variance figure.) This is the headline metric of brief §8 item 2, and every past "repair rate improved" claim in this project, including ones made earlier in this cycle, was quoted with more precision than the measurement supports.

**Target scenarios:**

| Scenario | Baseline | After |
|---|---|---|
| `filter-on-impossible-status` (the flagship) | 0/3 | **3/3** |
| `ambiguous-them` | 0/3 | **3/3** |
| `send-invoice-outbound` (not a target; was a baseline failure) | 0/3 | **3/3** |
| `carry-over-filter-not-inherited` | 0/3 | 1/3 |
| `ambiguous-update` | 0/3 | 0/3 |
| `figure-is-not-a-filter-value` | 0/3 | 0/3 |
| `between-two-dates` | 0/3 | 0/3, now failing **by asking** rather than by dying (§13 row 6, as predicted) |

**Five scenarios fell from 3/3 to flaky, and none involves an ask:** `website-traffic` (the pre-existing `=%` percentage check), `link-clicks` (`find` chosen over `compute`), `channel-reach` and `automations-ran` (both "the planner returned malformed arguments twice", provider-side), `sum-for-unknown-service` (did not report an unmatched filter). `update-contact-phone-he` 2/3 → 0/3 and `add-task-no-title-en` 1/3 → 0/3. With the attempt rate identical at 222/270, the suite redistributed rather than regressed.

**Asks: 22 of 270 attempts** — 0 true, **3 false**, 15 expected, 4 unjudgeable, of which 7 were asked by the model in its own words (the LLM-4 channel, now visible and counted for the first time). By class: `invented_date` 3 expected + **3 false**; `model` 6 expected + 1 unjudgeable; `unidentified_subject` 3 expected + 3 unjudgeable; `unknown_filter_word` 3 expected.

**The false-ask figure is provisional and must be re-derived by field, not by descriptor.** `validateSemanticTermNotBypassed` pushes one descriptor **per value**, so `status in [pending, in_progress]` yields two descriptors sharing one ask key: the owner sees one question while the per-class count reads two. `tasks.status` is one of the measured sentences, so this is live. Pass 2 divides by field.

**Read this with §13's three disclosures.** The three false asks are all `invented_date` on `transactions`, in scenarios that still pass, so the only new source of a wrong question is T9's datetime widening. Everything else in that column belongs to the pre-existing check, which now fires one round earlier.

**The ask-turn latency split (SA-R-8).** `latency_ms` for turns that ended in an ask, reported separately from turns that ended in an answer, because an ask costs two repair calls before the question appears and C-3 makes latency the ceiling. The lever, if the figure is bad, is ordering the ask-class check before the repair branch, and that is a decision for the gate rather than a guess now.

**The false-ask rate (Q-B, AC-15), defined before the measurement and not after.** A false ask is an ask raised during the cold run whose **suppressed plan**, the plan that existed when the check fired, passes the scenario's own `expect` block under the harness's existing `assertPlan`. An ask whose suppressed plan fails `assertPlan` is a true ask. Reported as counts **per ask class per run**, plus the union across the three runs. Never one blended percentage. Three exclusions, written down now:

1. the 6 scenarios that already expect a clarification (`ambiguous-update`, `ambiguous-pronoun`, `out-of-scope`, `ambiguous-them`, `unsupported-question`, `filter-on-impossible-status`) are expected asks: out of the numerator, reported separately;
2. scenarios with no plan expectation (writes asserted on outcome, `expect: none`) are **unjudgeable**: counted and reported as such, never silently counted as true asks;
3. the suppressed plan is eval-only by construction. It rides in `debug`, which is already `NODE_ENV === 'development'` gated, and AC-22 guards that it never appears in a production response.

No target is asserted. The number is the deliverable, and the gate after this cycle is decided on it.

**What the gate actually rests on** (added per SA's condition 4, and SA is right that the plan leaned too hard on the eval delta). Four green of nine, against a noise band of at least ±3 on a 90-scenario suite, is a signal and not a demonstration. The three figures that are not noisy carry the decision:

1. **The per-family unit tests** (AC-8, AC-13), deterministic by construction because `validatePlan` is pure and synchronous, so they prove each check does what it claims regardless of what any model does on the day.
2. **The repair rate from `token_usage`** (80.4 per 100 plans at baseline), which brief §2.3 establishes as a controlled measurement of the planner rather than production telemetry.
3. **The false-ask counts per class**, which is the number nobody has ever had and the one that decides whether asking is worth it.

The eval delta is reported, with every difference explained, and is read as corroboration rather than as the result.

**What systematically inflates the false-ask figure, named before it is read** (SA-C-3, and extended after the rebuild). Three sources, none of them a defect to be fixed in this cycle, and the number cannot be interpreted without them:

1. **A pre-existing check, on 8 fields.** `validateSemanticTermNotBypassed` predates this cycle and has always asked — in validator jargon — when a term-declaring field is filtered to a value the request never mentions. Measured, it still questions five of the seven sentences the reviews collected as false asks: "what did I earn last month", "show me settled invoices", "show me the late invoices", "which invoices are still open?" and "הצג לי חשבוניות שטרם שולמו". What this cycle changed for them is the words the owner reads. **The figure will be dominated by this check**, so it must be read per class, and `ungrounded_filter_value` is the class to read separately.
2. **An English derived-field label.** "remind the contacts who **have** bookings" against the label "has bookings": a prefix test bridges a suffix added, not a word exchanged. Pinned as a known false ask in `write-subject-grounding.test.ts`. Latin-script, so the Hebrew work does not touch it, and stemming English is the hand-written morphology Platform Design Principles forbid.
3. **Negation, in every language.** "not partly refunded" says both words; "חשבוניות שלא שולמו" is two tokens. This family reads words, not clauses, and fails permissive on purpose. It suppresses questions rather than raising them, so it does not inflate the figure — it is here because it bounds what the figure means.

**Hebrew inflection was the fourth and is fixed** (§20.4), which is why the counts are now split by language as well as by class: a residue that is concentrated in Hebrew is a different decision from one spread evenly, and the harness prints both.

**One thing the repair-rate figure cannot see** (SA-C-9): the plan-cache path now runs the grounding checks, so a cached plan whose wording no longer grounds its filters is re-planned where it used to be served. Correct, and it can only add model calls. Practically zero today — the cache has no live entries and had no December hits — and invisible to the eval, which runs `--no-cache`.

---

## 16. What I will not do

- **No prompt-rule fix for the enum or grounding families.** C-1, AC-14, brief §7's biggest risk. No sentence, example, rule number or tool-schema wording is added to the planner's system prompt or `planTool.ts` for F-2 or F-3, and no entry is added to any prompt-side vocabulary list. Two things in this plan touch text the model reads, and neither is a prompt rule: the repair message for the new F-2 class, which is a problem string in the same family as every other problem string, and F-4's stable prefix (C-V). Both are the deterministic checks' own output, which is the sanctioned channel.
- **No tidying of the comment corpus** in `lib/business-os/bizql/**`. Every guard names the production incident that created it; two of those comments are what make C-1 enforceable. AC-20. New checks carry their own incident-style comment, which is this file's convention, not an exception to it.
- **No second grounding matcher.** `saidIt` is extended, not duplicated (SA-R-1).
- **No string parsing of problem text** to recover an entity, field or value (SA-R-4).
- **No removal of `'a grouping was asked for and dropped.'` from `SOFT_PROBLEMS`** (SA-R-2).
- **No change to `PendingChoiceStore.MAX_ATTEMPTS`** (SA-R-13, C-4).
- **No prompt scoping, no strict structured output, no cost work** (C-6, C-7, brief §2 and §6).
- **No weakening of the two known-flaky Hebrew scenarios' assertions** (AC-18).
- **No commits, no reverts, no restaging** of anything in the working tree.

---

## 17. Out of scope

Slices 3 to 7 in full: handoff with a working link, "what needs me today", wider forms, automations as data, the catalog-to-handlers parity test, the `AnswerRenderer` `'USD'` default (the `2,050.00 $ ש"ח` bug stays open), and the dead plan cache in production. Settings, tax, Stripe, intake forms, plan and credits are permanently excluded by D-4. Entitlement gating of the chat stays in shadow. Mounting the panel on more pages is slice 3.

**Named follow-ups, recorded here so the next cycle does not rediscover the scope** (SA's condition 2, SA-W-20):

| Follow-up | Why it is not here | What it touches |
|---|---|---|
| A month or year `$date` anchor | Q-1: out of this cycle, explicitly, not deferred by silence | `DATE_ANCHORS` (`types.ts:51-84`), `resolveDate`'s switch, `ANCHOR_WORDS` **in both directions** (the answer line renders it and the pending-fill path parses a reply back into an anchor), and `plannerVersion()`, which keys the plan cache. Four call sites and its own measurement: a date-grammar slice |
| `authorisesEveryone` is a substring test | SA-W-13: tightening it creates new refusals on a guard whose own comment records that over-refusing killed turns, and it would land in the same diff as the licence widening, making the measurement unreadable | `validatePlan.ts:2854`. `text.includes('all')` matches "call", "small", "finally"; `'כל'` matches inside longer Hebrew words. A known hole, with its line number, for the next cycle |
| `business_profile.set_availability` reachable from the chat | C-VI: availability is configuration, which D-4 puts permanently in the UI. Removing a catalog action is not an additive change and it is a product question | A decision for TL and BA, not a defect |
| **Extract the grounding module** (`GroundingRequest`, `saidIt`, the six checks, `SOFT_PROBLEMS` and its two predicates) into `planner/grounding/` | ARCH-6, and its own reason for waiting: a 900-line mechanical move lands as a delete-plus-add across exactly the comment corpus that is this cycle's review artefact | Its own commit, after the measurement, with `git log --follow` and a comment-count assertion. One shared dependency, `flattenWhere` |
| **Extract the whole post-repair decision** into a pure `decideAfterRepairs` | ARCH-8. The ask-before-ship ordering is still pinned by a source-level guard because the behaviour cannot be reached without mocking five modules | Goes with ARCH-6's module |
| **Mutate `data` values are never grounded against an enum** | ARCH-9. `validateLiteralAgainstEnum` is reached only through `validatePredicate`, so a write's values are unchecked: had the measured "update it" plan written `{"$date":"monday"}` nothing would have objected. The higher-damage direction is the less covered one | The natural pair for reconciling `MutateExecutor.isGroundedIn` behind this cycle's `GroundingRequest` type |
| **An optional `clarification` branch in the tool schema** | LLM-7, and worth separating in the record: the structured-output experiment that made the repair rate worse **forbade** a shape, and this would permit one. A different experiment, prompt-side, with its own measurement | Not this cycle, C-1's blast radius |
| **The eval's statistical readout** | LLM-9: three runs cannot support a pass/flaky/fail trichotomy (a scenario with true reliability 0.8 shows 3/3 about half the time), the attempt-level rate is the better headline, and today's date in the user message is the one unpinned input | QA's report may use it; the harness change is not this cycle |
| **The plan cache and the embedding lookup** | LLM-11: 281 rows over 26 catalog-version keys, 74 lifetime hits, and 1.6 embedding calls per plan at ~218 ms buying about 3%. Slice 7 already lists it; the grounding checks on the cached path make the case sooner | Slice 7 |
| **`scripts/planner-bench/run.ts` splits hard from soft** with `!isSoftProblem(p)`, and five classes just became soft | ARCH-11 / SA-C-8: any before-and-after against an older bench run compares two definitions | One line in the QA report, or leave the bench out of the comparison by name |
| **`authorisesEveryone` is a substring test** | SA-W-13: `includes('all')` matches "call", "small", "finally"; `'כל'` matches inside longer words. Tightening it creates new refusals on a guard whose comment records that over-refusing killed turns, and it would land in the same diff as the licence widening | `validatePlan.ts`, the `EVERYONE` list. Next cycle, with its own measurement |
| **`ToggleLeft` / `ToggleRight` are unused imports** in `ChatCommandPanel.tsx` | SA-C-6: slice 0 removed the button they belonged to, so they belong to slice 0's commit, not this work | RM, whichever commit owns slice 0 |

---

## 18. Open questions for SA

All five closed by SA's workplan review, recorded here with the ruling (SA's condition 2). SA's own § SA Review Notes section A holds the full reasoning.

- [x] **Q-1 — `between-two-dates`. CLOSED: the date anchor is out of this cycle, explicitly.** My recommendation accepted. `ANCHOR_WORDS` is read in both directions, `resolveDate` switches on the anchor and `plannerVersion()` keys the plan cache, so a new anchor touches the compiler, the renderer, the reply parser and the cache key and needs its own measurement. The scenario stays red with the reason in the QA report; the follow-up with its four call sites is recorded in §17.
- [x] **Q-2 — CLOSED: yes to all three, the fan-out one on three conditions.** SA's reason for yes rather than no is one I had not checked: `requiresConfirmation` returns true for `risk === 'send'`, so the worst case of a soft fan-out problem is an approval card naming the recipient count, not a send. The three conditions are built into the tasks: the exhausted path never ships a write (T12 and a named guard in T17), `authorisesEveryone` untouched (T11), and QA told (§7, §13).
- [x] **Q-3 — CLOSED: yes, extend `saidIt`, no second matcher.** The exposure is larger than I measured: **142** label strings across the three languages contain a space after normalisation, so each one is a false ask waiting. Two conditions in T5: the single-token path byte-identical, and permissive-only.
- [x] **Q-4 — CLOSED: yes, acceptable.** `validateNotAScattergun` needs three unfiltered entities, so a single unfiltered `find contacts` passes it, and separating "find a contact" from "show me my contacts" is morphology, which Platform Design Principles rule out. The consequence I had not drawn: `runConversation` stops at the first failing turn, so that scenario cannot be counted green at all. §13's arithmetic now says four, not five.
- [x] **Q-5 — CLOSED: the risk is real, with two free mitigations and then measure it.** (a) The F-2 message names the two legal moves **and** the `clarification` option, copying the fan-out licence message's own shape rather than inventing one; that is the check's own output and so is not a prompt rule under C-1. (b) No further detector for the dropped-filter evasion this cycle: `filter-on-impossible-status` expects `clarificationOrFailure`, so an answer produced by dropping the filter keeps the scenario red and the evasion is measured rather than silent. (c) No word list, under any framing.

---

## 19. Branch and tree hygiene

`git branch --show-current` reports `fix/one-chat-stack`. I am not on `main` and I did not create the branch. Three things for TL and RM before any commit:

- This branch already carries slice 0 uncommitted: the three dead chat stacks deleted, 26 files, and seven guards re-pointed.
- The same tree carries an **unrelated** body of work (needs-you booking links: `needsYouPresenter.ts`, `NeedsYouCard.tsx`, `needsYouOpenLinks.guard.test.ts`, `BookingsTab.tsx`). It must not be mixed into a chat commit.
- So RM should decide whether slices 1 and 2 belong on `fix/one-chat-stack` behind slice 0, or on a branch of their own. I have committed nothing, reverted nothing and restaged nothing.

---

## SA Review Notes

**Workplan review by SA — 2026-12-09**
**Status:** Approved with conditions. The ten blocking findings below are folded into the task list by Dev; no second workplan round. SA checks them at code review.

Read for this review, against the code rather than the quotations: `validatePlan.ts` (`SOFT_PROBLEMS` :1664-1682, `isSoftProblem` :1696, `ASK_INSTEAD_PROBLEMS` :1725, `saidIt` :1893, `validateAskedGroupingNotDropped` :1953, `validateSemanticTermNotBypassed` :1995, `validateNamedDateHasDigits` :2057, `validateLiteralAgainstEnum` :1004, `validateNotAScattergun`, `validateNoFabricatedThreshold` :2719, `authorisesEveryone` :2854, the fan-out licence :2884-2910, the `validatePlan` signature :2859, and every `problems.push` call site); `Planner.ts` (:288-348 the cache-validate path, :381-414 the stable-prefix flag, :449-455 the vocabulary load, :745 the model's own clarification, :811 validate, :860-877 the repair loop, :896-956 the double gate); `route.ts` (:1493-1553 `remember`, :1602-1624 debug and the clarification branch, :2003-2025 the answer path); `ConversationMemory.ts` (the context type, `save()`'s whitelist :186-213, `renderContextForPrompt`); `catalogPrompt.ts` (`renderUserVocabulary` :304, `loadUserEnumLabels` :402); `describePlan.ts` (`labelOf` :138, `valueLabel` :151); `dates.ts` + `types.ts` (`DATE_ANCHORS`, `isIsoCalendarDate`, `containsCalendarDate`, `ANCHOR_WORDS`); `resolveTarget.ts` (`MAX_CANDIDATES` :46); `ChatCommandPanel.tsx` (:982-985, :1647-1674); `run-eval.ts` (`assertTurn` :700-769, `runConversation` :779-781, the cache-served line :950-983); `scenarios.json`; and the catalog itself, enumerated programmatically rather than counted by hand.

**Verdict in one line.** This is the best workplan I have reviewed in this area. The three statements I asked for are all present and all correct, the probes earned their place, and the four contradictions that correct me or the brief are right on the evidence. Ten things would each cost a rework cycle if Dev met them mid-build; two of them (SA-W-1, SA-W-3) would stop the cycle from working at all while every test Dev has planned still passed.

---

### A. Rulings on Dev's five open questions (section 18)

**Q-1 — `between-two-dates`. A month/year anchor in `dates.ts` is OUT of this cycle. Explicitly out, not deferred-by-silence.**
Dev's recommendation is accepted. Verified: `DATE_ANCHORS` (`types.ts:51-84`) carries `now`, the four day boundaries, start/end of week and month, and the seven weekdays. There is no month-name and no year anchor, so a month-named range cannot be expressed without an absolute date, and `validateNamedDateHasDigits` refuses an absolute date in a message with no digit. The grammar and the guard do contradict each other for that sentence. But `ANCHOR_WORDS` is read in **both** directions (its own comment: the answer line renders it, and the pending-fill path parses a reply of "מחר" back into `{$date:'tomorrow'}`), `resolveDate` switches on the anchor, and `plannerVersion()` keys the plan cache off the prompt. A new anchor therefore touches the compiler, the renderer, the reply parser and the cache key, and it needs its own measurement. That is a date-grammar slice, not "ask when unsure". `between-two-dates` stays red, with the reason recorded in the QA report, and what this cycle delivers for it is the dead turn becoming a question. Record it in section 17 as a named follow-up with the four call sites above, so the next cycle does not rediscover the scope.

**Q-2 — Yes to all three, and the fan-out one yes with three conditions. Taken class by class, because they are not the same risk.**

*`invented_date`: yes.* Today it is fatal and the owner gets "I didn't quite follow that" for a sentence the chat understood perfectly well except for one year. Decision 3 forbids that. The detector widening is deterministic and is the right phase.

*`invented_figure`: yes.* Same reasoning. Note the class is only reachable as an ask when it is the **only** problem left, because of the double gate at `Planner.ts:896`, so the exposure is narrower than it reads.

*The fan-out licence: yes, and here is the reason it is yes rather than no.* I went looking for what actually stands between a soft fan-out problem and an email. `requiresConfirmation` (`MutateExecutor.ts:3362-3367`) returns true for `action.risk === 'send'`, so a fan-out send is parked behind an approval card naming the recipient count. The worst case of making the licence soft is therefore the pre-guard state the brief describes: an approval card the owner reads, not a send. That is a materially smaller risk than the wrong-answer-about-money this cycle exists to fix, and the licence check keeps `authorisesEveryone` as its escape hatch. Three conditions, all testable:

1. **The exhausted path must never ship a write.** This is the one that worries me and the workplan does not state it. With `ASK_CLASS_PREFIXES` in `SOFT_PROBLEMS`, the fall-through at `Planner.ts:942` ships the plan when the ask branch does not return. Section 9 says exhausted returns the handoff sentence, which is right, but nothing in the task list pins it. Required: when the chosen ask is `exhausted` and the plan contains a `mutate` or `for_each`, the turn ends in the handoff sentence and the plan is discarded. A guard test asserting it, by name, in `ask-not-repeated.test.ts`.
2. **The widened licence keeps `authorisesEveryone` exactly as it is** (T11 already says so). Do not tighten it in this cycle: see SA-W-13.
3. **It is listed for QA as a behaviour change** (SA-W-9).

**Q-3 — Yes, extend `saidIt`. Do not add a second matcher.**
Verified and the exposure is larger than Dev states. `saidIt` normalises the needle, splits the **utterance** on spaces, and tests `token.startsWith(needle)`, so a needle containing a space can never match any single token: the result is always `false`. Enumerated over the catalog, **142 label strings across the three languages contain a space after normalisation** (`invoices.status.partially_refunded` en "partly refunded", `proposals.status.sent` he "נשלחה וממתינה לתשובה", `abandoned_bookings.status.converted` en "came back and booked", and so on). Every one of those is an owner naming their own status in their own words and being asked about it: the exact false ask SA-R-12b says to fail away from. Widening F-2 to 33 fields without fixing this would make the false-ask number meaningless. Two conditions: the single-token path is byte-identical to today, pinned by the existing `semantic-bypass.test.ts` cases (I checked the `paid` / `unpaid` case at `:79`: needle `paid` is one token, so it is unaffected); and the extension is permissive-only, so it can add matches and never remove one.

**Q-4 — Yes, acceptable, with one consequence Dev has not drawn.**
I looked for a deterministic signal for "find a contact" and agree there is none that is not a word list. The nearest existing check, `validateNotAScattergun`, needs **three** unfiltered entities, so a single unfiltered `find contacts` passes it, and separating "find a contact" from "show me my contacts" is morphology. Platform Design Principles rule out the word list. So leave turn two non-deterministic. The consequence: `runConversation` **stops at the first failing turn** (its own comment at `:775-777`), so turn three is never evaluated on a run where turn two fails, and at turn two's measured ~1/2 the scenario cannot be claimed as green. See SA-W-14.

**Q-5 — The risk is real. Two mitigations, both free, and then measure it rather than guess.**
The evasion is not hypothetical: the probe already showed the model stepping around `validateLiteralAgainstEnum` by inverting the predicate rather than taking either offered option, and "nothing grounds this filter" does invite dropping the filter. For `invoices.status` the dropped filter is caught by F-3 only when a cue word was said, and "archived" is not a cue, so the evasion ships a list of every invoice under the owner's word. Rulings: (a) the F-2 message must name the two legal moves and **include the `clarification` option explicitly**, copying the fan-out licence message's own shape ("Say who with a filter on X, or ask with `clarification`") rather than inventing a new one; that is the check's own output and so is not a prompt rule under C-1. (b) Do not add any further detector for the dropped-filter evasion in this cycle: `filter-on-impossible-status` expects `clarificationOrFailure`, so an answer produced by dropping the filter keeps the scenario **red** and the evasion is measured rather than silent. That is the honest place to leave it. (c) Do not add a word list, under any framing.

---

### B. Adjudication of Dev's seven contradictions (section 5)

Each checked against the code, not against the brief.

| # | Verdict | What I verified |
|---|---|---|
| **C-I** | **Stands. Brief §5.B.2 defect 2 is misdiagnosed and this workplan's reading is correct.** | `scenarios.json` holds exactly **6** scenarios with a `turns` block: `carry-over-filter-not-inherited`, `figure-is-not-a-filter-value`, `who-is-the-client-after-a-total`, `reschedule-needs-only-the-new-time`, `bulk-email-all-active-contacts`, `bulk-email-all-active-contacts-he`. `runConversation` (`run-eval.ts:781`) builds `const base = { promptTokens: 0, … }` and never writes `promptTokens` again, and the summary at `:960` computes `cached = report.filter(r => r.avgTokens === 0 …)`. So the "6 served from the plan cache" line is an artefact of the harness, not a cache fact. The narrower real exposure Dev names is also correct: `contextual` (`Planner.ts:288-294`) is false on a conversation's first turn and the route never passes `skipCache`, so turn one genuinely can be served. The brief should be corrected; this workplan is the record until it is. |
| **C-II** | **Stands.** | Verified above under Q-1. The scenario's own `expect` is `anyEntity: ['invoices']`, and `assertTurn`'s `wantsPlan` branch reports "no plan to assert" for a clarification, so a question fails it exactly as a dead turn does. The brief's classification of it under the date family is wrong in the way that matters: it is a grammar gap, not a guessed value. |
| **C-III** | **Stands, and it is the most important correction in the section.** | `assertTurn` (`run-eval.ts:729-757`) sets `wantsPlan` from `op \| entity \| anyEntity \| agg \| groupBy \| mustFilter \| mustNotFilter`, and with no plan pushes "no plan to assert: the turn asked a question instead of planning". So `mustNotFilter` alone is **not** satisfied vacuously by a clarification: `figure-is-not-a-filter-value` turn two and `carry-over-filter-not-inherited` turn three both need a correct plan. The checks doing double duty as repair instructions first and asks only as the fallback is the right design and is what makes those two reachable at all. |
| **C-IV** | **Stands, and the exposure is 142 label strings, not "seven fields".** | See Q-3. |
| **C-V** | **Stands but is incomplete. This is SA-W-1 and it is the sharpest finding in this review.** | F-4's message is dynamic at its head, as Dev says. So is **F-1's**: `validateNamedDateHasDigits` opens with `steps[${index}]:`, and `path = steps[${index}]` is the head of roughly forty unrelated problems in this file. A prefix of `steps[` would make every structural problem in the plan soft **and** askable. T9 says only "pushes a descriptor" and does not mention a prefix, so as written the class either never matches (stays fatal, silently, with every planned test still green) or matches everything. |
| **C-VI** | **Stands as an observation. Correctly not actioned.** | Noted for TL and BA rather than for this cycle: whether `business_profile.set_availability` belongs in the catalog at all under D-4 is a product decision, and removing a catalog action is not an additive change. Record it in section 17 beside the date anchor. |
| **C-VII** | **Stands. My SA-R-5 count was wrong and is withdrawn.** | Enumerated from `CATALOG` rather than counted: **33** fields declare `enumValues`, **21** of them carry `enumLabels`, and **zero** labelled fields are partially labelled: every labelled field labels every value in `en`, `he` and `es`. So SA-R-5's "3 lack `he` and 3 lack `es`" does not reproduce, and its "36" was wrong. Dev's list of the 12 unlabelled fields is exactly right, including that there are **eight** currency lists and that the subscription field is `plan_subscriptions.status` (SA-R-5 named four and `subscriptions.status`). **SA-R-5's rule survives unchanged** and is what the 12 unlabelled fields make necessary; only its arithmetic was wrong. |

Two corrections to the workplan's own inventory, found the same way (SA-W-11): `semanticTerms` is declared on **8** fields, not 7. The missing one is `contacts.stage`, which is also the only `enumSource` field, so it is the single field where the two mechanisms interact and it is the subject of the SA-R-6 decision. And `semanticTermCues` is declared on **one** field, `invoices.status` (`catalog.ts:818`), not two: `installments.status` does not declare cues. F-3's blast radius is therefore one field, not two.

---

### C. Did the constraints survive? Checked one by one.

| Constraint | Verdict |
|---|---|
| **Every new check deterministic, in the validator, never a prompt rule** (C-1, AC-14, brief §7's biggest risk) | **Survived.** Section 16's first bullet is the strongest statement of C-1 I have seen written by a Dev in this repo, and it correctly identifies the only two places text the model reads changes: the new F-2 problem string and F-4's stable prefix. Both are a check's own output, which is the sanctioned channel, and the existing problem strings already carry repair instructions of exactly that kind. No sentence, example, rule number or tool-schema wording is proposed for `Planner.ts`'s prompt construction, `planTool.ts` or `catalogPrompt.ts`. I will walk those three files' diffs at code review. |
| **No plugin-specific or value-specific hardcoding** (Platform Design Principles) | **Survived, with one thing to watch.** T6 expresses the check over declared catalog data only, and T13 says no hand-written status, entity or plugin name in the sentence builder. The thing to watch is `describeAsk.ts`'s `WORDS` table: a per-class, per-language template table is the same shape `describePlan.ts:104` already has and is not a word list about the domain. Any status name, entity name or value appearing literally in `describeAsk.ts` is an automatic code-review rejection, as SA-R-15 said. |
| **The incident comments preserved, not tidied** | **Survived.** Section 16's second bullet, T4's "every existing comment stays verbatim", and the undertaking in §14 to list every comment block the diff touches in the handover note. That last offer is accepted and it makes AC-20 cheap. One addition: the comment above `SOFT_PROBLEMS` is **inside** the array literal (`:1667-1679`, between the second and third entries). Replacing two literals with a spread moves that comment's anchor. It must end up attached to the entry it is about, or reworded only to the extent of saying where that entry now comes from, and the 69%-to-81%-and-293-to-262 measurement and the `status neq "paid"` incident must both survive verbatim. |
| **`validatePlan` stays synchronous and DB-free** | **Survived, and the mechanism is right.** `validatePlanWithAsks(plan, request?)` with the labels arriving as an optional field on `GroundingRequest`, loaded in the planner's existing `Promise.all`, keeps the function pure. `validatePlan` as a one-line wrapper keeps the `:1661` contract comment true. All four non-planner callers (`SavedPlanStore.ts:194`, `saved-plans/route.ts:82`, `applyAlternative.ts:144`, plus the tests and `scripts/planner-bench/run.ts`) keep compiling untouched. |
| **No validator jargon can reach an owner** | **Survived in design.** Nothing parses a problem string; the sentence is built from a typed descriptor and catalog labels in the one layer that holds the language. Two notes. The model's own `clarification` (`Planner.ts:745`) is a separate path, correctly left alone, and AC-1's guard must not be read as covering it because it is model prose and not validator phrasing. And `remember(\`asked: ${clarification}\`, …)` at `route.ts:1622` puts the string in the **turn summary** as well as in `pendingQuestion`, and the summary is rendered into the next prompt: T14 must make the summary the rendered sentence too, not only `pendingQuestion`. |
| **`ASK_CLASS_PREFIXES` feeding both lists makes "soft but not askable" unrepresentable** | **True at the level of the prefix strings, and that is not where the risk lives.** The derivation does make the two lists impossible to get out of step, and it is the right construction. But it guarantees nothing about whether a prefix matches the message its check actually pushes, or whether it matches somebody else's. Both failure modes are silent and both are severe: a prefix that matches nothing leaves the class fatal with every planned test still green, and a prefix that matches too much makes unrelated hard problems soft and askable. The construction needs a guard to mean anything at runtime: SA-W-2. |

---

### D. The plan as a plan

**Is the 19-task sequence buildable in that order?** Yes, with two ordering notes. T5 (`saidIt` multi-token) must land **before** T6, because T6's grounding candidate set is dominated by labels and 142 of those label strings cannot match until T5 is in: building T6 first would produce a check that asks on almost every labelled field and a day spent debugging the wrong thing. The task list has them adjacent and in the right order; keep them that way and do not land T6 without T5. Second, T4 depends on SA-W-1 being settled, so T4 moves after the prefix decision rather than before it. T2 and T3 are unaffected by everything in this review and Dev may start on them immediately.

**Is `askDescriptor.ts` plus `describeAsk.ts` the right seam, or an over-abstraction?** The right seam, and I considered the alternatives. One module cannot work: the validator may not see a language and the renderer may not see a plan problem, so the type and the sentence cannot live together. Three modules would be worse. The split also mirrors the existing `planner/` and `render/` boundary that `describePlan.ts` already sits on, so it is not a new axis. Two shape notes rather than objections: `PlanAsk` is the natural carrier for the suppressed plan (SA-W-3), and `askKey` returning `askClass:entity.field` is the right granularity, so two different ungrounded fields on one entity produce two consecutive asks, which decision 8 permits.

**Does §14 plus §15 let the GATE decision be made?** Mostly, and the one gap is that the plan leans too much on the eval delta. Five green of nine is 5, the noise band is at least ±3, and SA-W-14 takes the realistic expectation to four. A four-scenario improvement is one point outside the noise band on a 90-scenario suite: it is a signal, not a demonstration. What actually carries the gate is the three things that are not noisy: the per-family unit tests (AC-8, AC-13, deterministic by construction because `validatePlan` is pure), the repair-rate figure from `token_usage` (80.4 per 100 plans baseline, a controlled measurement of the planner per brief §2.3), and the false-ask counts. Section 15 should say that explicitly so the gate is not read off the eval line alone.

**The false-ask metric.** The definition is right, it is fixed before the measurement as Q-B required, the three exclusions are correctly carried over, and I verified both facts it rests on: `assertTurn` reads `payload.debug?.plan`, and `run-eval.ts` forces `NODE_ENV=development` for exactly that reason. It has one hole that makes it uncomputable as written, SA-W-3, and one that makes it misreport if the suppressed plan is put in the wrong field. Fix both and the metric works. The harness repairs in T18 are correctly scoped and C-I's diagnosis is what makes them cheap.

**Load-bearing things missing.** Three, all in the blocking list: where `asked` is cleared (SA-W-7), the F-2 field scope (SA-W-4), and the prefix guard (SA-W-2). Nothing else material is absent. Section 19's branch note is the right call and is RM's to answer, not mine.

---

### Blocking findings

| # | Finding | Lands in |
|---|---|---|
| **SA-W-1** | **Every ask class needs a unique, stable leading clause, and C-V names only one of the four that need one.** `validateNamedDateHasDigits` opens `steps[${index}]:`, and `path` is the head of around forty unrelated problems in this file, so `steps[` as a prefix would make every structural problem soft and askable: the opposite of the construction's intent, and it would ship invalid plans. Required: F-1 gets a stable clause exactly as F-4 does; T6's and T7's new messages are written to start with their declared prefixes; the fan-out licence's existing `steps: this fans out over EVERY` is already stable and must not be reworded. Keep each existing instruction text verbatim after the new clause (C-V's approach is right, it is only under-applied). | `validatePlan.ts` T4, T7, T9, T10, T11 |
| **SA-W-2** | **The two-lists-from-one-table construction needs a guard or it guarantees nothing at runtime.** It makes the lists impossible to get out of step, which is what SA-R-2 asked for, but says nothing about whether a prefix matches the message its own check pushes, or matches another check's. Both failures are silent. Required guard, in `everyAskClassHasASentence.guard.test.ts` or beside it: for every entry in `ASK_CLASS_PREFIXES`, (a) a fixture plan exists whose problem starts with it, so a class cannot be declared askable without being reachable, and (b) it is not a prefix of any problem produced by a representative plan that should not ask, so a broad prefix cannot silently soften the hard checks. Without (b) SA-W-1 can regress at any time. | new guard test |
| **SA-W-3** | **The suppressed plan has no carrier, so AC-15 and Q-B cannot be computed, and the obvious fix would corrupt the eval.** `PlanAsk` is `{ descriptor, exhausted }` with no plan, and `Planner.ts:917-919` deliberately returns no plan on the ask path ("a plan beside it would be a second answer"). T14 then reads `debug.suppressedPlan = plan?.steps`, where `plan` is `outcome.plan`: undefined on that path. Required: the suppressed steps ride on `PlanAsk` (for example `suppressedSteps?: unknown[]`), **never** on `outcome.plan`, and the route puts them in `debug.suppressedPlan` and **never** in `debug.plan`. The second half is not a style point: `assertTurn` reads `payload.debug?.plan` as the plan that shipped, so a suppressed plan placed there would be asserted as if it had run, silently inverting every clarification-expecting scenario and the false-ask metric that reads them. | `askDescriptor.ts` T2, `Planner.ts` T12, `route.ts` T14, `run-eval.ts` T18 |
| **SA-W-4** | **T6 does not state which fields it applies to, and as written it asks on nearly every query.** "Per step, per field, whatever the operator; if nothing in the haystack grounds it, push" has no field scope, so a filter on `due_date`, `amount`, `email` or any reference field has no `enumValues`, no labels, no terms and no cues: nothing can ground it, so the check fires every time. Required: the check applies only to fields that declare `enumValues` **or** `enumSource`, stated in the code with a comment, and non-enum filter values are named as out of scope for this cycle. The probe's insight is still honoured: within that scope the rule is about the field and any operator, which is what the measured `neq` chain requires. | `validatePlan.ts` T6 |
| **SA-W-5** | **Section 6's "fails permissive" is backwards for this family, and the reasoning will mislead whoever reads it next.** These checks fire when nothing grounds a value, so **fewer** grounding candidates means **more** asks: a missing vocabulary fails strict, not permissive. `loadUserEnumLabels` returns `{}` on any failure by design, so one transient read error would turn every `contacts.stage` filter into a question. The behaviour §14's test table pins is the correct one; only the stated rule is wrong. Required: state the rule as a skip, in the code and in §6: a field whose grounding vocabulary is unavailable (an `enumSource` field with no labels threaded in) is **skipped entirely**, never asked about. That is the real permissive direction and it is what SA-R-12b mandates. | `validatePlan.ts` T6, workplan §6 |
| **SA-W-6** | **T7's "covers every legal value, so it can match nothing" is unsound over `or` and `not`.** `flattenWhere` (`:1873-1891`) walks `and`, `or` and `not` into one flat list and **discards the connective** on purpose, which is correct for its existing per-predicate callers and wrong for a check that reasons about satisfiability: `neq` over every value is contradictory under AND and matches everything under OR. Required: T7 reads the top-level conjunction only, not `flattenWhere`'s output, and says so in a comment. A false positive here is a hard rejection of a legitimate plan, because T7 is message-independent and therefore also fires for `SavedPlanStore`, `saved-plans/route.ts` and `applyAlternative` (which rejects on `length > 0`, not on softness). | `validatePlan.ts` T7 |
| **SA-W-7** | **`asked` is never cleared, so the cap outlives the chain it was meant to bound.** `remember` spreads `...context` first (`route.ts:1544`), so a field persists across turns until something overwrites it, and the answer path already does exactly this for `pendingQuestion: undefined` (`:2009`). Without the symmetric line, an owner who asks, answers and gets a correct answer is given the handoff sentence instead of a question the next time that class legitimately fires, for up to 30 minutes. Required: clear `asked` where `pendingQuestion: undefined` is set, in the same object and for the same reason, and pin it in `ask-not-repeated.test.ts`. The loop decision 8 forbids is unaffected, because nothing is cleared on a turn that produced no answer. | `route.ts` T14, test T17 |
| **SA-W-8** | **T11's "if there is no `target`" collides with an existing hard check, so that branch is dead on arrival.** `validateStep` (`:1257-1281`) already pushes a hard problem for a mutate with no target whenever `action.needsTarget !== false`. A plan carrying both that and a new soft class fails `problems.every(isSoftProblem)` and stays fatal, so no ask is produced and the new check looks broken. The live cases are an action declaring `needsTarget: false` (which is what the `ambiguous-update` probe hit: `business_profile.set_availability`) and a `target.find` whose values are ungrounded. Required: T11 states which branches are live, and for `ambiguous-update` specifically, says whether the ask comes from F-5 or from T9's datetime widening, because both would fire on that plan and only one needs to. Also check the ungrounded-`target.find` branch against `resolveWrites`, which already asks "which one" through `PendingChoiceStore` one layer down: two mechanisms asking the same question is worse than either. | `validatePlan.ts` T11 |
| **SA-W-9** | **Section 7's "exactly one previously-shipping behaviour changes" is wrong: the fan-out widening is a second.** Today the licence fires only on an **empty** filter (`:2901`, `where.length === 0`). The probe's `ambiguous-them` plan carries `contacts where has_bookings = true`, so today it is valid and **ships** to an approval card. Widening the test from "is there a filter" to "did anyone ask for this filter" makes a previously-shipping turn ask. The direction is right and Q-2 approves it, but Q-C's "one entry changes" no longer describes the cycle and QA will not re-check what the workplan does not list. Required: §7 and §13 list the fan-out widening as a second shipping-behaviour change, and name its most likely false ask, which is a legitimate request whose filter is grounded in a user label rather than in a catalog word ("send my customers a reminder" against a business whose stage label is its own word). The consequence of that false ask is a question rather than a send, which is why it is acceptable. | workplan §7, §13, QA report |
| **SA-W-10** | **`isOfferable` must not be built on `valueLabel`, or SA-R-5's rule is satisfied by an English fallback.** `labelOf` (`describePlan.ts:138-141`) returns `labels[language] ?? labels.en`, so a value with no Hebrew label still renders, in English, inside a Hebrew sentence: precisely what Q-2 and AC-5 forbid. Reusing `valueLabel` for the rendered chip text is right and is what T13 should do. Deciding **offerability** must test `field.enumLabels?.[value]?.[language]` directly. No field is partially labelled today (C-VII), so this is a guard against the future rather than a live bug, which is exactly what AC-2's extension is for: the guard must assert label presence in the owner's language, not that a string came back. | `askDescriptor.ts` T2, guard T17 |

### Advisory findings

| # | Finding |
|---|---|
| **SA-W-11** | **Two corrections to §4's inventory**, both verified programmatically. `semanticTerms` is on **8** fields, not 7: the omitted one is `contacts.stage`, which is also the catalog's only `enumSource` field and the subject of the SA-R-6 decision, so it is the one field where both mechanisms meet and the one most worth a test. `semanticTermCues` is on **one** field, `invoices.status`, not two: F-3's blast radius is one field. Neither changes a decision, and §4's own point stands that the guard computes the counts itself. |
| **SA-W-12** | **The offered values re-enter the haystack through `pendingQuestion`, which partly defeats the check on the next turn.** This is the F-2 twin of the `lastAnswer` trap Dev correctly spotted for F-4. After an ask that offers five labels, the next turn's haystack contains all five, so the planner may pick a different one of the five and it is grounded. The hole is bounded: picking one of five values we ourselves offered for that field is a far smaller error than inventing `cancelled` for "archived", and AC-12 depends on the tapped label being in the haystack. Not worth mechanism this cycle. Worth a comment at the haystack construction saying it, so the next person does not read it as a bug, and worth a line in the QA report if any false ask traces to it. |
| **SA-W-13** | **`authorisesEveryone` is a substring test and already over-licenses.** `text.includes('all')` matches "call", "small", "finally", "shall"; `'כל'` matches as a substring of longer words. So "call them a reminder" or any message containing "all" inside a word licenses a fan-out over everyone, today, before this cycle. **Do not fix it here.** Tightening it creates new refusals on a guard whose comment records that over-refusing killed turns, it is not in the requirement, and it would arrive in the same diff as the widening in SA-W-9, making the measurement unreadable. Record it in §17 as a named known hole with this line number, so the next cycle has it. |
| **SA-W-14** | **The realistic expectation is four green, not five, and §13 should say so.** `runConversation` stops at the first failing turn, and `carry-over-filter-not-inherited` turn two is measured at about 1/2, so turn three is not reached on a failing run and the scenario cannot be counted green at a stable rate. Dev's instruction to QA to verify turn three directly is the right response; the arithmetic in §13's closing line needs to follow it. Combined with the ±3 noise band, this is why the gate must rest on the unit tests, the repair rate and the false-ask counts rather than on the eval delta: see section D. |
| **SA-W-15** | **`GroundingRequest.userEnumLabels`'s key shape is not `entity.field`.** `loadUserEnumLabels` keys by the **source** (`${source.table}.${source.valueColumn}`, i.e. `crm_pipeline_stages.stage_key`) and its comment explains why: any field pointing at the same vocabulary resolves from one entry. The validator must therefore look up through `field.enumSource`, not through the field key. Getting this wrong yields a silently empty map, which under SA-W-5's corrected rule means "skip" rather than "ask", so it fails safe but invisibly. Say the key shape in the type's doc comment. |
| **SA-W-16** | **Two small shape notes.** `PlanAsk` should carry the suppressed steps (SA-W-3) rather than growing a parallel return. And T14's `remember` call must make the **summary** the rendered sentence as well, not only `pendingQuestion`: today it is `asked: ${clarification}` and the summary is rendered into the next prompt through `renderContextForPrompt`, so AC-3's "appears nowhere in the stored conversation state" covers it. The route test in §14 already asserts the right thing; this is about the implementation step naming it. |
| **SA-W-17** | **Latency, and one thing I checked so Dev need not.** Adding `loadUserEnumLabels` to the existing `Promise.all` at `Planner.ts:449` is concurrent with `resolveBosLlmSettings` and `renderUserVocabulary`, which already queries the same table, so C-3's ceiling is not engaged and §6's reasoning is sound. SA-R-8's ask-turn latency split stays as agreed, and the lever if the figure is bad stays "order the ask-class check before the repair branch", decided at the gate on data. Do not short-circuit the repair loop in this cycle. |
| **SA-W-18** | **Checked and not a risk, so Dev need not re-derive it.** `SOFT_PROBLEMS`' spread does not disturb `isSoftProblem`'s prefix semantics, which the multi-read case depends on (`:1684-1698`): the two literal entries keep their exact strings and the multi-read message still opens with "this plan reads N things", so it stays fatal. `validateLiteralAgainstEnum` continues to skip `enumSource` fields (`:1046-1051`) and must keep doing so: the new check grounds against the message, it does not decide validity, so the two do not overlap. And SA-R-11 holds: `defaultScope` injects in the compiler, after validation, so a system-added predicate can never be read as a model guess. |
| **SA-W-19** | **CLAUDE.md compliance of the diff as planned.** Rule 3: confirmed again by grep across the ten files in §11, zero `console.*`, so there is no conversion debt and nothing to flag to the user. Rule 1: no new data access, and the one per-user read goes through `loadUserEnumLabels` with `scopedToUser: true` honoured, so §11's "never reveal a value from another business" stays structurally satisfied. Rule 6: no `any` in the descriptor, the offered-values array or the grounding request; `route.ts`'s one pre-existing `: any` is out of scope. Rule 7: the ask descriptor remains the only new pattern. Rule 5 and the provider factory: untouched, and this cycle removes model calls rather than adding them. Logging: the ask class on the request logger with the correlation id, as T12 and T14 state. Tests: `tests/jest-no-network.ts` is a `setupFiles` entry and §14's mocking plan is correct; `tests/business-os-chat/` is the sanctioned exempt harness and nothing else in this diff may reach the network. |
| **SA-W-20** | **Two things to carry into §17 as named follow-ups, so they are not rediscovered.** The month/year date anchor with its four call sites (Q-1), and `business_profile.set_availability` being reachable from the chat at all (C-VI), which is a product question for TL and BA under D-4 and not a defect. SA-W-13's `authorisesEveryone` substring hole makes a third. |

---

### Conditions for approval

1. Fold **SA-W-1 through SA-W-10** into the task list and the affected sections. All ten are local; none changes the shape of the cycle or the six targets.
2. Record the **Q-1 to Q-5 rulings** above in §18, marking each closed, and move Q-1's and C-VI's follow-ups into §17 with SA-W-13's.
3. Correct **§7's "exactly one previously-shipping behaviour changes"** to two, and **§13's closing arithmetic** to four expected green with the reason.
4. Add to **§15** the statement that the gate rests on the unit tests, the repair rate and the false-ask counts, and that the eval delta alone is inside or adjacent to the noise band.
5. Keep **T5 before T6**, and settle SA-W-1 before T4.

No second workplan round. SA will verify all ten blocking items at code review, along with AC-14 (the diff of `Planner.ts` prompt construction, `planTool.ts` and `catalogPrompt.ts`), AC-20 (the comment diff, against the list Dev offered to produce in §14), and the `SOFT_PROBLEMS` comment anchor named under constraint 3 above.

### Approval

- [x] Workplan reviewed
- [ ] Workplan approved as written
- [x] **Approved subject to the conditions above.** Dev may start now on **T2 and T3**, which nothing in this review touches. T4 onward after conditions 1 and 5 are folded in.

---

**Code review by SA — 2026-12-09**
**Status:** Approved with conditions. Three blocking findings, all small; one is three lines of code and two are a test plus a disclosure. They must land before QA runs the measurement, because one changes behaviour and two change what QA is measuring.

Read for this review: the full diff of all ten modified files and both new modules, line by line, plus all seven new test files and the pre-existing suites over the changed code. Verified rather than taken on trust: the ten blocking findings from the workplan review, Q-2's three conditions, the comment corpus, the panel's provenance, and four behaviours I ran the real validator to settle. Dev's green claim reproduces exactly: `npx jest lib/business-os/bizql app/api/business-os/chat-v4 --ci` gives **65 suites / 852 tests passed**, including every pre-existing suite over the changed files. Jest cache cleared after. No build, no full typecheck, nothing committed, staged or reverted.

**Verdict in one line.** The ten blocking findings all landed, and several landed better than I specified. The three things below are what reading the code found that reading the tables would not: two undisclosed consequences of the new check and one hole in the widened fan-out licence that one level of nesting walks straight through.

---

### What I verified, finding by finding

| # | How it landed | Verified by |
|---|---|---|
| **SA-W-1** | **Landed, and better than specified.** Seven prefixes carry five classes, each unique and stable. `invented_date` gets `a date was worked out rather than read.` and `invented_figure` gets `a figure nobody gave was used as a filter.`, each with the original instruction text verbatim after the clause. The fan-out licence message is genuinely unreworded, which is right: its opening was already stable. | Read every prefix against the message its check pushes; `askClassPrefixes.guard.test.ts` bans `steps[`, bans a bare `steps:`, enforces a minimum length and asserts no prefix is a prefix of another. The ~40 `path`-headed problems are untouched. |
| **SA-W-2** | **Landed.** Both halves: `it.each(ASK_CLASSES)` drives a real plan per class and asserts the problem it pushes is recognised by `isSoftProblem`, `shouldAskInstead` and `askClassFor`; four fatal plans assert `problems.every(isSoftProblem)` is false. | Read the guard. One note under advisory. |
| **SA-W-3** | **Landed, exactly.** `suppressedSteps` on `PlanAsk` with a comment naming why it is not `outcome.plan`; the route writes `debug.suppressedPlan` and `debug.plan` is `undefined` on that path because `outcome.plan` is. `route.ask.test.ts` asserts `body.debug.plan` is undefined and that no `suppressedPlan` survives outside development. | Read both sites and the test. |
| **SA-W-4** | **Landed.** `if (!field \|\| (!field.enumValues?.length && !field.enumSource)) continue;` plus a `VALUELESS_OPS` skip for `is_null` / `is_not_null`, and a SCOPE paragraph in the comment saying dates, amounts, emails and references are a later slice. | Read the check; ran `amount gt 5` and `due_date is_null` through it: no problem raised. |
| **SA-W-5** | **Landed, with my backwards reasoning corrected in Dev's own words.** `if (field.enumSource && !own) continue;` under a comment headed NO VOCABULARY MEANS SKIP, NEVER ASK, naming `loadUserEnumLabels`'s empty-map-on-failure as the reason. Pinned in both directions: skipped without labels, asked with labels and no match, accepted when the owner used their own label. | Read the check and the three tests. |
| **SA-W-6** | **Landed.** `validateFilterCannotMatch` iterates `where` directly, skips any node carrying `and` / `or` / `not` / `relation`, and says why in the comment. The OR case is pinned negative. | Read it; ran the OR form and the AND form. |
| **SA-W-7** | **Landed.** `asked: undefined` sits beside `pendingQuestion: undefined` on the answer path, with a comment explaining the `...context` spread. | Read `route.ts:2099-2112`. |
| **SA-W-8** | **Landed by scoping down, which was the better of the two answers.** Both write-target branches are dropped: one is already hard in `validateStep`, the other is already asked by `resolveWrites`. `ambiguous-update` is fixed by T9's timestamp widening instead, and §13 row 2 says so. | Read `validatePlan.ts` for any mutate-side subject check: there is none. `nobody said who to act on.` is pushed from exactly one place, the fan-out branch. |
| **SA-W-9** | **Landed.** §13 row 3 names the fan-out widening as a second shipping-behaviour change and tells QA to re-check it. | Read §13. A third one is SA-C-1 below. |
| **SA-W-10** | **Landed.** `offerableValues` tests `field.enumLabels?.[value]?.[language]` directly, with a comment saying why `labelOf` cannot decide it. The catalog-wide guard walks every enum field in all three languages and has an anti-vacuous assertion on the field count. | Read both, and the guard's `plan_subscriptions.status` / `insights.severity` cases. |

**Q-2's three conditions.** All three hold. (1) The ask branch returns before the accept-soft-problems branch, unconditionally, so an exhausted ask discards the plan for reads as well as writes, and `ask-not-repeated.test.ts` pins the ordering of the two returns at source level. That is the right call: reaching it through `plan()` would have meant mocking five modules and the test would have been about the mocks. (2) `authorisesEveryone` is byte-identical and still licenses the everyone case in all three languages, pinned. (3) Listed for QA in §13.

**AC-20, checked mechanically.** Across the whole of `lib/business-os/bizql`, **not one comment line was removed**: every `-` line in the diff is code or a message string re-indented, and I read all 50 of them. The `SOFT_PROBLEMS` block keeps the 69%-to-81% and 293-to-262 measurement and the `status neq "paid"` incident verbatim, with one added paragraph; the `NOT isGroundedIn` block, the `PREFIX, not substring` block, the fan-out licence block and `authorisesEveryone`'s are untouched. Dev's §12 comment table is accurate.

**The panel, which I was asked to check specifically.** 57 added, 172 removed, and **every removed line is slice 0's**: `handleV2Send` (142 lines), the `useV4API` state, the engine branch, its dependency-array entry and the V2/V4 toggle button. Dev's change is three additive pieces: `'clarification'` on the message union with its `clarificationOptions` field, a conditional in the existing `result.clarification` branch that keeps `{ type: 'ai' }` verbatim as the else, and one new render block placed before the `'choice'` block. The `'understood'` block (`msg.alternatives`) and the `'choice'` block (`msg.choice.options`) are untouched, and the plain-text clarification path survives for any ask with nothing to offer, which is the flagship `invoices.status` case. Surgical and additive, as the standing rule requires.

**CLAUDE.md.** Rule 3: every file in the diff is `console.*`-free, including both new modules. Rule 6: no `any` in `askDescriptor.ts`, `describeAsk.ts` or the new checks; `unknown[]` for the suppressed steps, narrowed at every read. Rule 1: no new data access except `loadUserEnumLabels`, which is an existing repository-layer reader with `scopedToUser` honoured, called once on a turn that asks. Rule 7: one new pattern, the one approved. AC-14: no change to `planTool.ts`, to `catalogPrompt.ts`'s prompt construction, or to any prompt wording in `Planner.ts` — the only text the model newly reads is the new checks' own problem strings, which is the sanctioned channel. Logging: Pino throughout, `askClass` on the request logger with the correlation id.

---

### Blocking findings

| # | Finding | Lands in |
|---|---|---|
| **SA-C-1** | **A third previously-shipping behaviour changes, on the exact utterance whose incident comment this file quotes twice, and the tests are arranged so it cannot be seen.** I ran it: `'any invoices past their due date?'` with `status neq "paid"` now produces `nothing in the request grounds this filter.` and an `ungrounded_filter_value` ask. The vocabulary for `invoices.status` is the seven values, their labels in three languages, the term `unpaid` and its cues (`owed`, `owe`, `owes`, `owing`, `outstanding`, and the Hebrew and Spanish equivalents); "past their due date" is none of them. That utterance is the one `SOFT_PROBLEMS` and `validateSemanticTermNotBypassed` both record as measured: made hard, it was refused three times and the turn died. It does **not** become fatal now, it becomes a question, so the incident's lesson is not violated and under D-6 the outcome is defensible. What is not acceptable is that nobody can see it. The pre-existing pin at `semantic-bypass.test.ts:103` filters on the `bypass` prefix, so it still passes while the behaviour underneath it changed; and `filter-value-grounding.test.ts:256-267` **reworded the fixture** to "any overdue invoices that are not paid yet?", under a comment that visibly argues itself into a corner ("the FIELD is grounded by 'due date'… and it is not, so the honest pin is the one below"). Required: pin the **original** utterance with its real plan and the new expectation, keep the reworded case as the second assertion, name it as the third shipping-behaviour change in §13 and §15, and tell QA, because on this evidence it is a strong candidate for the largest single contributor to the false-ask number. | `filter-value-grounding.test.ts`, workplan §13 and §15 |
| **SA-C-2** | **One level of nesting defeats the widened fan-out licence, and I conditioned Q-2's approval on that guard.** `predicateNamesItsGroup` returns `true` for any node with no `field` ("Not a shape this check understands: do not object"), and an `and` / `or` group is exactly such a node. I ran it: the measured `contacts where has_bookings = true` fan-out for "send them a reminder" correctly asks, and the identical plan with that one predicate wrapped in `{ and: [ … ] }` produces **zero problems and zero asks**. `flattenWhere` exists in this file precisely because the planner does emit nested `where` groups, so this is not a theoretical shape. It is **not a regression** — the old licence passed any non-empty `where` too, and the write is still parked behind a confirmation card — but it leaves the guard protecting a send thinner than its own comment claims, and the fix is to recurse into `and` / `or` (treat the group as named only if one of its members is), which is about three lines plus one test. Do not touch `authorisesEveryone` while in there. | `validatePlan.ts` `predicateNamesItsGroup`, `write-subject-grounding.test.ts` |
| **SA-C-3** | **The two known false-ask sources are documented only inside test comments, where the gate will not read them.** `write-subject-grounding.test.ts:102-121` pins that "remind the contacts who have bookings" **asks**, because the derived label is "has bookings" and the owner wrote "have"; `filter-value-grounding.test.ts:135-150` records that a Hebrew plural against a singular label (`שבוטלו` against `בוטלה`) misses. I confirmed both against the real validator, and the second raises **two** problems on a sentence where the owner plainly named the status in their own language. **Recording rather than fixing is the right call** and I want that on the record: a suffix exchanged cannot be matched without stemming, stemming is morphology, and morphology here is a hand-written word table, which Platform Design Principles and my own SA-R-12b both forbid. The judgement that is missing is where it is written down. These are the dominant systematic sources of the one number this cycle exists to produce, and §15 presents that number with no mention of them, while §12's four declared deviations do not include this one. Required: a paragraph in §15 naming both sources, the reason neither is being fixed, and the instruction that the false-ask figure must be read with them in view; plus a line in §12's deviation list so it is declared where the other four are. No code change. | workplan §12 and §15 |

### Advisory findings

| # | Finding |
|---|---|
| **SA-C-4** | **Split the false-ask counts by language as well as by class.** The harness prints per class per verdict, which is what Q-B asked for. But SA-C-3's second source is Hebrew morphology specifically, the scenarios already carry `language`, and the counts are being produced for the first time: adding the language to the `byClass` key is one line and turns "the number is high" into "the number is high in Hebrew", which is a different decision at the gate. Worth doing while T19 is still unrun. |
| **SA-C-5** | **The flagship question does not use the owner's word, and Q-3 says it should.** `validateFilterValueIsGrounded` sets `guessed` but never `saidWord`, so for "show me invoices that are archived" the sentence is the generic branch ("Which status did you mean, for the invoices?") rather than §3.1's illustrative "You do not have an \"archived\" state…". The `saidWord` branch is reached only by `dropped_grouping`, which has a cue word to quote. I accept the outcome: identifying which word in the sentence was the unresolvable one needs either a word list or prose parsing, and both are forbidden. But AC-6 has QA judging Q-1 to Q-7 on the real sentences, and this is a known, reasoned Q-3 gap rather than a defect: say so in §13 row 1 so QA does not file it. |
| **SA-C-6** | **`ToggleLeft` and `ToggleRight` are now unused imports** in `ChatCommandPanel.tsx:5`. Slice 0's, not Dev's: slice 0 removed the toggle button they belonged to. It is in the same diff the user will read, so it should go, in whichever commit RM decides owns slice 0. |
| **SA-C-7** | **`chooseAsk` lies about its return type on empty input.** `asks[0]` is `undefined` when the array is empty, and the signature promises `AskDescriptor`, so a future caller that forgets the `askable.length > 0` guard gets a crash in the renderer rather than a type error. The one live caller does guard it. A `[first, ...rest]` parameter, or returning `undefined`, costs nothing and closes it. |
| **SA-C-8** | **`scripts/planner-bench/run.ts` splits hard from soft with `!isSoftProblem(p)`,** and five classes just became soft. Its "hard" count will drop and its soft count rise with no code change, so any before-and-after against an older bench run is reading two different definitions. Not this cycle's work; worth one line in §17 so the next person does not chase it. |
| **SA-C-9** | **The plan-cache path now runs the grounding checks,** so a cached plan whose wording no longer grounds its filters is re-planned where it used to be served: correct, and the comment says so, but it can only increase model calls. Practically zero today (brief slice 7: zero entries, zero December hits) and invisible to the eval, which runs `--no-cache`. Note it in §15 as a thing the repair-rate figure cannot see rather than leaving it to be discovered. |
| **SA-C-10** | **The non-overreach guard tests four fatal plans, not the forty.** The strongest form of SA-W-2(b) would assert that no declared prefix matches any problem a representative corpus produces. What is there — four fatal plans, the structural `steps[` ban, the minimum length and the no-overlap test — covers the failure mode well enough that I am not asking for more. Recorded so the next person knows which part is a sample. |
| **SA-C-11** | **Two assertions in `askSentenceHasNoJargon.guard.test.ts` check their own fixtures** (`expect(language).toBe('he')` at :121, `expect(exhausted).toBe(true)` at :172). They pass unconditionally and say nothing about the code. Harmless, but they inflate the assertion count and read as coverage. |
| **SA-C-12** | **Chip keys are the label** (`key: option.label`). Distinct within every enum field today, so no duplicate-key warning is reachable; the stored `value` is the stabler key if it is ever touched again. |
| **SA-C-13** | **Judgement on Dev's four declared deviations, for the record.** (1) `chooseAsk` in `askDescriptor.ts`: **right**, and better than my seam. Decision 8's rule is six lines and pure, and testing it through `Planner` would have been testing the mocks. (2) No `offerable` on the descriptor: **right**, and it is the same argument I made for keeping the language out of the validator. One home for the decision. The `term` field is a genuine improvement: `dropped_grouping` asking about "ממתין או באיחור" rather than about `unpaid` is the difference between a question and a riddle. (3) Exhausted discards the plan for reads too: **right**, and stronger than the condition I wrote. My condition named writes because writes are where the damage is; Dev's rule is "if we could not establish what they meant, do not answer", which is simpler to hold and strictly safer. (4) The fan-out check wider than the read-side one: **sound, and the asymmetry is correctly argued** — on that path a false ask costs one question and a missed catch costs a business emailing a group it never chose, which is the exact inverse of the read side, so the thresholds should differ. It does **not** reintroduce SA-W-4's risk: the widening is confined to the `over` step of a `for_each` and cannot fire on an ordinary read. Its one gap is SA-C-2. |

---

### Conditions

1. **SA-C-1** — pin the original utterance, and disclose the third shipping-behaviour change in §13 and §15.
2. **SA-C-2** — recurse into `and` / `or` in `predicateNamesItsGroup`, with a test for the wrapped shape. Leave `authorisesEveryone` alone.
3. **SA-C-3** — write the two known false-ask sources into §15 beside the metric, and into §12's deviation list.

All three must land **before QA runs T19**: SA-C-2 changes behaviour, and SA-C-1 and SA-C-3 change what the report has to say. No further SA round for SA-C-1 and SA-C-3, which are a test and two paragraphs; SA will read SA-C-2's three lines alongside QA's report. Everything else above is advisory and may be folded in or declined with a note.

### Approval

- [x] Code reviewed against the ten blocking findings, Q-2's conditions, AC-14, AC-20 and CLAUDE.md
- [x] Dev's test claim independently reproduced: 65 suites, 852 tests, all passing; Jest cache cleared
- [ ] Code approved as it stands
- [x] **Approved subject to the three conditions above. Code approved for QA once they land.**

---

**Re-review by SA — 2026-12-09 (consolidated fix round, after the second-architect and LLM reviews)**
**Status:** Approved with conditions. No behaviour change is required. Four conditions, all documentation, and three of them are about what QA's report must say — which is why they gate the measurement rather than follow it.

Read for this review: both independent reports in full (ARCH-1 to ARCH-13, LLM-1 to LLM-13), then the current code rather than Dev's table. Everything below marked "measured" I ran myself against the real `validatePlanWithAsks` and `describeAsk`: 25 sentence/plan pairs covering both reviewers' probe tables, the flagship in three languages, the inversion guard, the inherited-filter negatives, the derived cues and the dead-end copy. Dev's test claim reproduces exactly: **66 suites / 910 tests passed**. Jest cache cleared. Nothing committed, staged, reverted or stashed; `npm run eval:chat` not run.

**First, the part of this that is mine.** Both reviewers found, from measurement, the thing I missed. My SA-C-1 found one instance of it — "any invoices past their due date?" — and I read it as a single incident sentence needing a pin and a disclosure. It was the general case: the premise "the owner did not name this field's vocabulary" is the normal condition of ordinary queries, and five of the seven measured sentences were correct plans. I approved a check whose repair message's only satisfiable move was the failure the brief opens with. The two reports are right and the rebuild is right.

**Verdict on the rebuild.** `validateUnknownEnumWord` is a better check than either report proposed. ARCH-1 and LLM-7 both asked for the refusal signal to be carried across repair attempts in the planner; Dev re-derived the same condition statelessly — the literal is not a legal value **and** the owner said it — which keeps `validatePlan` pure, needs no cross-attempt history, and fires on exactly the same turns. Measured on both probe tables:

```
ASKS    show me invoices that are archived     unknown_filter_word(said: archived)
silent  any invoices past their due date?      (SA-C-1 dissolved)
silent  what did I earn from paid invoices     silent  show me my bookings next week
silent  המשימות הפתוחות שלי                     silent  all nine LLM-3 Hebrew rows
```

and the English flagship sentence is now, verbatim, the one §3.1 promised: *"You do not have a status called "archived" for invoices. Which did you mean?"* `saidWord` is populated, so Q-3 and ARCH-2/LLM-5 are delivered rather than argued about. The Hebrew matcher works on every form both reports listed, and the inverse guard that would catch a regression is real and non-vacuous.

**On the extra condition Dev added and neither reviewer specified** (the owner must have said the word): **approved.** A value the model invented from nowhere has a legal repair — pick a real value, or use the declared term — so repairing it is right, and if the model then excludes every value instead, `impossible_filter` catches that with no message dependency at all. Measured: "show me my old invoices" with `status eq "archived"` stays silent on the ask channel and repairs, which is the intended division. The condition also buys the thing that makes the class worth having: a question that can always quote the owner's word.

**On asking at attempt 0.** This was advisory in LLM-6 and Dev took it. Verified at the source: the `unrepairable` branch sits above both the repair branch and the soft gate, so for `unknown_filter_word` and `unidentified_subject` the question arrives without the two repair calls. Confirmed also that nothing else changed: every other class still reaches `attempt < 2`, so C-III's double duty survives and the two scenarios that want a correct plan still get the problem named first. One real consequence is undisclosed, SA-D-3.

---

### Findings

| # | Finding | Blocking? |
|---|---|---|
| **SA-D-1** | **The flagship class fires only when the model transcribes the owner's word, not when it translates it — so it is materially weaker for Hebrew and Spanish owners, and nothing says so.** Measured, holding the plan identical and varying only the pair: <br><br>`ASKS` — "show me invoices that are archived" / literal `archived`<br>`ASKS` — "muéstrame las facturas archivadas" / literal `archivada`<br>`ASKS` — "תראה לי חשבוניות archived" / literal `archived`<br>`ASKS` — "תראה לי חשבוניות בארכיון" / literal `בארכיון`<br>**`silent`** — "muéstrame las facturas archivadas" / literal `archived`<br>**`silent`** — "תראה לי חשבוניות בארכיון" / literal `archived`<br><br>The check requires `saidIt(message, literal)`, and the literal is whatever the model wrote. The model sees an English enum vocabulary, so for a non-English owner it will often emit the English-looking token rather than transcribing their spelling — and then the owner's word is nowhere in the plan and the class cannot fire. This is **not** fixable by matching across scripts: that is forbidden by the user's standing rule and by §11, and correctly so. The fallback for those owners is the pre-rebuild path: a hard refusal, a repair, and then `impossible_filter` if the model excludes everything or nothing at all if it drops the filter. **Required: §13 row 1 and §15 state that the class fires on the owner's own spelling and name the translated-token case as out of reach, with the measured pairs.** The gate must not read "the archived class is solved" as language-neutral; it is solved for an owner whose word the model copies. | **Blocking (disclosure)** |
| **SA-D-2** | **Dev's unnamed finding is confirmed, with one correction that changes what QA must write.** Measured: five of the seven false-ask sentences are still questioned — "what did I earn last month", "show me tasks I need to do today" (twice), "מי ביטל לי פגישה", "show me the late invoices", "which invoices are still open?", "show me settled invoices", "הצג לי חשבוניות שטרם שולמו" — every one by `validateSemanticTermNotBypassed` under `ungrounded_filter_value`. I checked its provenance: that check predates this cycle, is soft, and its problem was the **single original member** of `ASK_INSTEAD_PROBLEMS`, so in production today those turns already end in a question after two failed repairs — the unintelligible one. Dev's conclusion stands: slice 1 makes those questions readable; it does not create them. **The correction:** the frequency is not identical. The new `repeatedAsk` short-circuit makes that class ask one repair round earlier, so it will ask somewhat *more* often than today, not the same. **Ruling: not this cycle's work.** Changing it would be a third redesign of this family inside one cycle, with no measurement behind the change and eight fields of blast radius; the `catalog.ts:752-756` decision ARCH-1 cites applies to it with equal force. **Required in §15 and in the QA report template:** the false-ask counts are reported per class, `ungrounded_filter_value` is labelled as pre-existing behaviour this cycle made legible, and the gate decision is read off the classes this cycle created (`unknown_filter_word`, `impossible_filter`, `inherited_filter`, `unidentified_subject`) plus the pre-existing one reported beside them. The harness already keys its counts by class, so this costs nothing but the sentence. | **Blocking (reporting)** |
| **SA-D-3** | **The `repeatedAsk` short-circuit removes the second repair round, which is the round §13's scenarios 4 and 5 depend on.** `attempt > 0 && askable.some(key in askedLastAttempt)` ends the turn in a question where two rounds used to be spent. Right for latency, and I would keep it. But `figure-is-not-a-filter-value` and `carry-over-filter-not-inherited` both want a **correct plan** reached by repair, and they now get one round instead of two. If either stays red, "the second repair was removed" is a candidate cause that QA would otherwise not know to consider, and §13 still predicts their outcome on the two-round assumption. **Required: one line in §13 and §15.** | **Blocking (disclosure)** |
| **SA-D-4** | **One comment now asserts the opposite of what the code does, in the file whose comments are the architecture document.** `saidItInHebrew`'s block is headed *"WHY IT STILL REFUSES THE INVERSION"* and argues *"'שולמה' against 'לא שולמה' is two tokens, and the negation is a separate word."* Being two tokens is precisely why it does **not** refuse: the negation is invisible to a word matcher. Measured: `חשבוניות שלא שולמו` with `status eq paid` is now silent, where before this round it asked. **And the reframing that matters more, which neither report found:** `"invoices that were not paid"` with `status eq paid` was **already silent before this cycle**, and so is `"facturas no pagadas"`. The inversion guard only ever worked for the single-word form "unpaid". So this is not a Hebrew regression — it is a pre-existing, language-symmetric hole that the Hebrew widening brought Hebrew into line with, and `hebrew-inflection.test.ts:80-92` pins it honestly and names the English parity. I considered blocking this and did not: the behaviour is a decision, it is tested, the direction is the mandated one, and QA's number is unaffected. **Required before commit: correct that one block** so it says the inversion is refused for the one-word form and that a separate negation word is not read, pointing at the test. Keep everything else in it. | **Advisory, must fix before commit** |
| **SA-D-5** | **Dev's first disagreement is upheld, and its measured consequence must be recorded.** Generating `semanticTermCues` only for single-member terms is correct, and the argument is better than the reviews' proposal: for `unpaid = ['sent','overdue']`, deriving cues from both members' labels would make an owner who says "sent invoices" look like they asked for the whole `unpaid` grouping, and the repair instruction would then push a *wrong* filter. That is a false repair, which is worse than the missed catch. Two things to record rather than leave implied. **(a)** Measured, the derivation adds cues for exactly **one** term in the whole catalog — `bookings.status.upcoming = ['confirmed']`, giving `confirmed / מאושרת / confirmada`. So LLM-3's item 2 is substantially **not** delivered: the English-only term grounding stays open for seven of the eight term-declaring fields, and this should not be recorded as done. **(b)** That one term is a new previously-shipping behaviour change: measured, "how many confirmed bookings do I have" and "כמה פגישות מאושרות יש לי" with no status filter now raise `dropped_grouping`. It belongs in the list QA re-checks. Also noted: `groundingWords` still reads `field.semanticTermCues` directly rather than `cuesFor(field)`, so the derived cue widens the dropped-grouping check but not the grounding vocabulary. One word, permissive direction, Dev's call. | Advisory |
| **SA-D-6** | **Dev's second disagreement is partially overruled, because it answers about the wrong one of two producers.** The argument — the number is model-invented, not owner data — is correct for `validateNoFabricatedThreshold`, whose literal is a figure the model wrote after a min/max compute. It does not hold for `validateFigureFromOurAnswerNotAFilter`, which takes its figure from `request.lastAnswer`: that is a total **we printed from the owner's own books**, and its message is the one LLM-12 actually quoted (`is filtered against ${JSON.stringify(value)}`, without "the literal"). Both push `invented_figure`, and the route logs `descriptor.problem`, so a revenue total reaches the log line. Low severity — a number, not free text, not a secret — but the stated reason is wrong for the producer in question, and that is worth correcting in the record. Either drop the figure from that one message or stop logging `problem` for that class. | Advisory |
| **SA-D-7** | **Dev's third disagreement is upheld in full.** ARCH-6 (extract `grounding/`): defer, and for the reason ARCH-6 itself gives and I gave at the workplan review — a 900-line mechanical move inside the one cycle where the comment diff is the review artefact destroys the only cheap way to check AC-20. Its own commit, after the measurement, with a comment-count assertion. ARCH-8 (`decideAfterRepairs`): defer, and record it as the right next step; it would turn `ask-not-repeated.test.ts`'s source-text guard into a behaviour test, and that guard is the one piece of this estate that tests the file rather than the function. LLM-7's optional tool-schema `clarification` field: defer, and I want the record to say why it is not covered by "structured output was tried" — the failed experiment *forbade* a shape and cost 45%→58% repairs; an optional additive field is permission, a different experiment, and it needs its own measurement and its own prefix-cache check because `plannerVersion()` keys the plan cache off the tool schema. Not in a cycle that is about to produce a baseline. | Advisory |
| **SA-D-8** | **Everything else from the three reviews, verified landed.** My SA-C-1 (dissolved by the rebuild, measured above, so withdrawn rather than fixed — correct), SA-C-2 (`predicateNamesItsGroup` now recurses; measured: the `and`-wrapped fan-out asks), SA-C-3 (both false-ask sources in §15), SA-C-7 (`chooseAsk` returns `undefined` and `askInstead` fails rather than ships), SA-C-12 (chip keyed on `value`). ARCH-4: the no-descriptor branch now synthesises from `askClassFor` and **asks** instead of shipping — the one place in the diff where a bug could have shipped a fatal-class plan is closed. ARCH-10: the dead-end sentence dropped its "which «entity» you mean" clause, which also removed the Hebrew gender error LLM-3 found. LLM-2: the repair frame now separates "may not be what was asked" from "is invalid". LLM-4: the model's own channel has `askClass: 'model'`, an `asked` key and a repeat guard producing `describeDeadEnd` — and the key is sentence-derived, which the comment admits is weaker than a class key. LLM-8: `ASK_CLASSES` is ordered by constraining power and `chooseAsk` sorts stably by it. LLM-13: the phrase path is no longer a raw `includes` — every word must be said by the single-word rule, which is permissive-only and cannot raise a question that was not already raised. All three new/changed guards are non-vacuous: the inflection guard generates `ש`/`ה` + plural forms per labelled value per language, which is exactly what the old matcher failed, so it would fail on a regression. | Advisory (verified) |
| **SA-D-9** | **AC-20 re-checked mechanically, and the panel re-checked for provenance.** Across `lib/business-os/bizql` the diff removes **exactly five** comment lines, and all five are Dev's own from round one: the "Deliberately no plan" and "`diagnostics` reports cache: 'miss'" notes in the planner's ask branch, whose reasoning now sits verbatim in `askInstead`'s doc comment ("Each of them must return NO PLAN… a plan beside it would be a second answer"). No pre-existing incident comment is touched, in this round or the last. Dev's count is exact. The panel is 63 added / 172 removed, the deletions byte-identical to round one and all slice 0's (`handleV2Send`, `useV4API`, the toggle); the `'understood'` and `'choice'` blocks are untouched and the plain-text clarification path is still the else branch. Still additive, still surgical. | Advisory (verified) |
| **SA-D-10** | **Two structural notes on asking at attempt 0, neither of which I want changed.** (a) The `unrepairable` branch sits above the soft gate, so a plan carrying an unknown word **and** an unrelated hard structural problem now asks rather than repairing the structural problem. Correct — no plan runs either way, and the owner's answer re-plans from scratch — but it means `problems.every(isSoftProblem)` is no longer the only route to a question, which is a change to the double gate that SA-R-2 described and the workplan should state in one line. (b) `impossible_filter` is **not** in `NO_REPAIR_ASK_CLASSES` although it is message-independent and strictly a bug. Leaving it repairable is the conservative choice and I would keep it; with `unknown_filter_word` now asking on attempt 0 the `neq` chain should rarely be produced at all, so this is close to moot. Record both. | Advisory |
| **SA-D-11** | **ARCH-9's scope measurement belongs in the gate note, and nobody has put it anywhere.** The mechanism scales — nothing in the new code names an entity, a status or a plugin, and I checked `describeAsk.ts` and all five new checks again this round. The *narrowing* does not: the grounding family inspects fields declaring `enumValues` or `enumSource`, about 33 of 287 fields, only on `find`/`compute` `where` clauses, and mutate `data` values are not checked against an enum at all — so "update it" is caught by the ISO-datetime widening and would not be caught had the model written `{"$date":"monday"}`. The higher-damage direction is the less covered one. The gate before slices 4 to 6 is therefore meaningful about one axis and silent about the rest, and "grounding is a precondition for coverage" must not be read as satisfied by it. ARCH-9's adjacent observation is the right next slice and I endorse it: `isGroundedIn` on the write path is a second grounding engine answering the same question differently, and reconciling it behind this cycle's `GroundingRequest` type would close the write-data hole. | Advisory |

---

### Conditions

1. **SA-D-1** — state in §13 and §15 that `unknown_filter_word` keys on the owner's own spelling, with the measured translated-token pairs, so the flagship claim is not read as language-neutral.
2. **SA-D-2** — state in §15 and in the QA report template that the false-ask counts are read per class, that `ungrounded_filter_value` is pre-existing behaviour this cycle made legible rather than created, and that the gate is decided on the classes this cycle built.
3. **SA-D-3** — one line in §13 and §15 that the second repair round is gone for a persisting ask class, so a red scenario 4 or 5 is not misattributed.
4. **SA-D-4** — correct the `saidItInHebrew` comment block before commit, and record the English parity: the inversion hole is pre-existing and language-symmetric, not introduced here.

Conditions 1 to 3 are documentation and gate the measurement because they change what QA reports; condition 4 is a comment and gates the commit, not the run. **No code change is required and no further SA round is needed:** QA may run T19 as soon as 1 to 3 are written, and SA will read condition 4's comment and the advisory items alongside QA's report.

A closing note for whoever reads the gate. This round replaced the cycle's largest check on measured evidence, three days of work after it was approved by me, and the replacement is narrower, better targeted and better documented than what it replaced. The two independent reviews earned their place, and so did the decision to rebuild rather than widen: a word list would have reopened the 230-dead-strings measurement the catalog records as tried and reversed. What the cycle will claim at the gate is smaller than what the workplan originally claimed, and it is now true.

### Approval

- [x] Both independent reviews read in full before the code
- [x] Both probe tables re-run against the current code by SA; the flagship, the Hebrew set, the inversion guard, the inherited-filter negatives, the derived cues and the dead-end copy all verified directly
- [x] Dev's test claim independently reproduced: 66 suites, 910 tests, all passing; Jest cache cleared
- [x] AC-20 re-checked mechanically (five removed comment lines, all Dev's own, relocated verbatim); panel confirmed additive over slice 0
- [ ] Approved as it stands
- [x] **APPROVED WITH CONDITIONS. QA may run the measurement once conditions 1 to 3 are written into §13 and §15; condition 4 before commit.**

---

## QA Testing Report

*Template note (kept for the second pass): must include the verbatim sentence produced for every ask class in English and Hebrew (AC-6); the false-ask counts per ask class per run with the three exclusions reported separately (AC-15); the cold run against the baseline with the excluded scenarios named (AC-16, AC-17); the ask-turn latency split (SA-R-8); and the plan-cache entry count recorded before each run (C-I).*

**QA — 2026-12-09 (pass 1 of 2: everything that does not need the golden set)**
**Test mode:** full, minus the measurement
**Strategy used:** A (Jest, independently re-run) + C (five `tsx` probe scripts driving the real `validatePlanWithAsks` → `shouldAskInstead` → `chooseAsk` → `describeAsk` chain) + source review of the route and the panel. Strategy D (manual browser) and the eval were not available to this pass — see Skipped.
**Focus:** schema / api / ui copy / security-adjacent (tenant scoping of offered values)
**Skipped:** `npm run eval:chat` — **deliberately not run.** The 90-scenario cold run was in flight in another session while this pass ran; a second run would double the spend and write into the `token_usage` rows the cycle's own figures are read from. **AC-15, AC-16, AC-17 and the SA-R-8 latency split are therefore PENDING and will be appended as pass 2.** No model call of any kind was made by QA, for the same reason. No browser check: the dev server is the user's and a `next build` would overwrite `.next`.
**Input source:** prompt keywords + §14's test plan + §20's three review rounds (SA-C-*, SA-D-*, ARCH-1, LLM-1, LLM-3 probe tables as the regression set)

### 1. Dev's test claim, re-run independently

`npx jest lib/business-os/bizql app/api/business-os/chat-v4 --ci --forceExit`

```
Test Suites: 66 passed, 66 total
Tests:       910 passed, 910 total
Time:        4.152 s
```

**66 / 910 confirmed exactly**, zero failed, zero skipped. Jest cache cleared afterwards.

Also run because the diff touches `lib/business-os/entitlements/__tests__/enforcementPoints.test.ts` (slice 0's path re-point, not this cycle's): `npm run test:bos-entitlements` → **386 suites / 10,835 tests, all green.**

CLAUDE.md spot checks: zero `console.*` across all nine changed/added source files; no `any` in `askDescriptor.ts` or `describeAsk.ts`; `asked` is **not** rendered into the prompt by `renderContextForPrompt` (the AC-3 half SA could only assert in a test).

### 2. Happy path and failure path, through the real chain

| # | Utterance + plan | Outcome | Verdict |
|---|---|---|---|
| H1 | "show me cancelled invoices" + `status eq cancelled` | 0 problems, 0 asks, **plan ships** | ✅ |
| H2 | "חשבוניות שבוטלו" + `status eq cancelled` (inflected Hebrew) | 0 problems, **plan ships** | ✅ |
| H3 | "show me my invoices" + no filter | 0 problems, **plan ships** | ✅ |
| H4 | "which invoices are unpaid?" + `{"$semantic":"unpaid"}` | 0 problems, **plan ships** | ✅ |
| H5 | "any invoices past their due date?" + `status neq paid` (the SA-C-1 incident sentence) | 0 problems, **plan ships** | ✅ SA-C-1 confirmed dissolved |
| F1 | "show me invoices that are archived" + `status eq archived` | `unknown_filter_word`, **asked at attempt 0**, `saidWord: archived`, no chips (7 values) | ✅ AC-7 |
| F1-he | "תראה לי חשבוניות בארכיון" + `status eq בארכיון` | `unknown_filter_word`, `saidWord: בארכיון` | ✅ |
| F2 | the shipped seven-`neq` repair shape | `impossible_filter` | ✅ |
| F3 | "show me archived bookings" + `status eq archived` | `unknown_filter_word` **with four chips** | ✅ AC-11 offering side |
| A1 | reply "overdue" with the question pending + `status eq overdue` | 0 problems, **plan ships** | ✅ AC-12 |
| A2 | reply "בוטלה" (the chip label) + `status eq cancelled` | 0 problems, **plan ships** | ✅ AC-12 / AC-11 in Hebrew |
| AC-21 | the same ask key presented twice | first asks; second returns `exhausted` → the handoff sentence, in both languages | ✅ |

Both sides of the threshold are real catalog fields, as Q-A intended: `invoices.status` (7) asks without listing, `bookings.status` (4) offers `confirmed / cancelled / completed / no-show` — in Hebrew `מאושרת / בוטלה / הושלמה / לא הגיע`, in Spanish `confirmada / cancelada / completada / no se presentó`.

Also verified deterministically, as the targets §13 predicts: **target 2** (`ambiguous-update`, the measured `set_availability` plan with the invented Monday 09:00–17:00) now raises `invented_date` → "Which date did you mean?"; **target 3** (`ambiguous-them`, `contacts where has_bookings = true`) raises `unidentified_subject` → "Who should this go to?"; **SA-C-2's fix holds** — the identical plan with that predicate wrapped in `{ and: [ … ] }` asks too; and `authorisesEveryone` still licenses "email all my contacts" to 0 problems.

### 3. Regression set 1 — the seven sentences that must stay silent (LLM-1 / ARCH-1)

Run per sentence, not summarised. **Four of the seven still produce a question**; all four from `validateSemanticTermNotBypassed`.

| # | Sentence | Plan filter | Outcome |
|---|---|---|---|
| 1 | "show me my bookings next week" | `bookings.status neq cancelled` | **SILENT**, 0 problems ✅ |
| 2 | "what did I earn last month" | `invoices.status eq paid` | **ASKS** `ungrounded_filter_value` ⚠️ |
| 3 | "show me tasks I need to do today" | `tasks.status in [pending, in_progress]` | **ASKS** `ungrounded_filter_value` ×2 (one per value, same ask key) ⚠️ |
| 4 | "מי ביטל לי פגישה" | `bookings.status eq cancelled` | **ASKS** `ungrounded_filter_value` ⚠️ |
| 5 | "המשימות הפתוחות שלי" | `tasks.status neq completed` | **SILENT**, 0 problems ✅ |
| 6 | "any invoices past their due date?" | `invoices.status neq paid` | **SILENT**, 0 problems ✅ |
| 7 | "show me settled invoices" | `invoices.status eq paid` | **ASKS** `ungrounded_filter_value` ⚠️ |

The four that ask are not this cycle's check — see §5 below for the provenance QA verified.

### 4. Regression set 2 — LLM-3's nine Hebrew rows, which must ground

**All nine ground. Zero asks, zero problems, in every row.** The Hebrew work landed.

| Message | Filter | Outcome |
|---|---|---|
| `חשבוניות מבוטלות` | `cancelled` | SILENT ✅ |
| `החשבוניות המבוטלות` | `cancelled` | SILENT ✅ |
| `חשבוניות שבוטלו` | `cancelled` | SILENT ✅ |
| `חשבוניות שנשלחו` | `sent` | SILENT ✅ |
| `החשבוניות ששולמו` | `paid` | SILENT ✅ |
| `חשבוניות שלא שולמו` | `{"$semantic":"unpaid"}` | SILENT ✅ |
| `חשבוניות באיחור` | `overdue` | SILENT ✅ |
| `cancelled invoices` / `facturas anuladas` | `cancelled` | SILENT ✅ (both) |
| `מה דחוף` | `tasks.priority eq urgent` | SILENT ✅ |

### 5. The three things SA required be disclosed, verified rather than restated

**(a) Which sentences `validateSemanticTermNotBypassed` still questions, and that it is the source.** The source is confirmed: every one of the asks in §3 carries the problem `a declared grouping was bypassed. steps[0]: '<entity>.status' is filtered to "<value>", which the request never mentions…`, which is pushed by `validateSemanticTermNotBypassed` and by nothing else. **Provenance verified in the diff, not assumed:** the only change to that function in this cycle is an `asks` parameter and the refactor of `problems.push(<expr>)` into `const problem = <expr>; problems.push(problem); asks.push({…})`. The message string is byte-identical and the detection logic is untouched. The check, its softness and its membership of `ASK_INSTEAD_PROBLEMS` all predate the cycle.

Two corrections to the record, because three different lists are circulating and none matches measurement:

- **Of the seven sentences in the reviews' tables, four are questioned** (§3 rows 2, 3, 4, 7), not five. Rows 1, 5 and 6 are silent.
- **Of the five sentences §15 names, all five are questioned** — measured: "what did I earn last month" ✅, "show me settled invoices" ✅, "show me the late invoices" + `status eq overdue` ✅, "which invoices are still open?" + `status eq sent` ✅, "הצג לי חשבוניות שטרם שולמו" + `status eq sent` ✅. SA-D-2's prose says "five of the seven" and then enumerates **seven** sentences, which is a third list again. The honest statement for the gate is: *seven distinct sentences were measured as questioned by this pre-existing check across the three lists; of the seven in LLM-1/ARCH-1 specifically, four are.*

**(b) The short-circuit makes them fire earlier, so more often, not identically.** Confirmed at source. `Planner.ts:1004` — `repeatedAsk = attempt > 0 && askable.some(key in askedLastAttempt)` — sits **above** `if (attempt < 2)`. `ungrounded_filter_value` is not in `NO_REPAIR_ASK_CLASSES`, so attempt 0 repairs; if attempt 1 raises the same ask key, the turn ends in a question there. Before this cycle it had a second repair round to escape in. So the class asks **one round earlier and therefore strictly more often**, and §15's "what this cycle changed for them is the words the owner reads" understates it in the direction that matters for the number. Recorded as Bug 8.

**(c) `unknown_filter_word` fires only on the owner's own spelling.** Confirmed, holding the plan fixed and varying only the pair:

| Message | Literal in the plan | Outcome |
|---|---|---|
| "show me invoices that are archived" | `archived` | **ASKS**, `saidWord: archived` |
| "muéstrame las facturas archivadas" | `archivada` | **ASKS**, `saidWord: archivada` |
| "תראה לי חשבוניות בארכיון" | `בארכיון` | **ASKS**, `saidWord: בארכיון` |
| "muéstrame las facturas archivadas" | `archived` | **silent on the ask channel** |
| "תראה לי חשבוניות בארכיון" | `archived` | **silent on the ask channel** |

So `"תראה לי חשבוניות בארכיון"` with a literal `archived` is silent, exactly as SA-D-1 states, and the Spanish equivalent behaves identically. What happens instead in those two rows is the pre-existing hard refusal (`"archived" is not a valid value for 'invoices.status'. Allowed: …`), so the turn repairs rather than asks — which is the pre-rebuild path. **The flagship claim is not language-neutral**, and nothing in §13 or §15 says so yet (Bug 8).

### 6. AC-6 — the verbatim sentence for every ask class, in English, Hebrew and Spanish

All eight declared classes were produced from **real turns through the real validator** (no hand-built descriptors) and rendered by `describeAsk`. A native speaker must read the Hebrew and Spanish columns; flagged items are in the bug list.

| Class | en | he | es |
|---|---|---|---|
| `unknown_filter_word` (invoices.status) | `You do not have a status called "archived" for invoices. Which did you mean?` | `אין סטטוס בשם "archived" לחשבוניות. למה התכוונת?` | `No tienes un estado llamado "archived" para facturas. ¿A cuál te refieres?` |
| `unknown_filter_word` (tasks.priority) | `You do not have a priority called "critical" for tasks. Which did you mean?` | `אין עדיפות בשם "critical" למשימות. למה התכוונת?` | `No tienes un prioridad llamado "critical" para tareas. ¿A cuál te refieres?` ⚠️ Bug 1 |
| `impossible_filter` | `Which status did you mean, for the invoices?` | `למה התכוונת בסטטוס של חשבוניות?` | `¿A qué estado de facturas te refieres?` |
| `ungrounded_filter_value` | `Which status did you mean, for the invoices?` | `למה התכוונת בסטטוס של חשבוניות?` | `¿A qué estado de facturas te refieres?` |
| `ungrounded_filter_value` (bookings, with chips) | `Which status did you mean, for the bookings?` | `למה התכוונת בסטטוס של פגישות?` | `¿A qué estado de reservas te refieres?` |
| `inherited_filter` (contacts.stage) | `Did you still mean only the contacts with that stage, or all of them?` | `התכוונת רק לאנשי קשר עם אותו שלב, או לכולם?` | `¿Seguías refiriéndote solo a contactos con ese etapa, o a todos?` ⚠️ Bug 1 |
| `inherited_filter` (tasks.priority) | `Did you still mean only the tasks with that priority, or all of them?` | `התכוונת רק למשימות עם אותו עדיפות, או לכולם?` ⚠️ Bug 2 | `¿Seguías refiriéndote solo a tareas con ese prioridad, o a todos?` ⚠️ Bug 1 |
| `dropped_grouping` (invoices, term `unpaid`) | `Only the ones that are sent or overdue, or all invoices?` | `רק נשלחה או באיחור, או כל החשבוניות?` ⚠️ Bug 2 | `¿Solo las que están enviada o vencida, o todas las facturas?` ⚠️ Bug 1 |
| `dropped_grouping` (bookings, derived cue `confirmed`) | `Only the ones that are confirmed, or all bookings?` | `רק מאושרת, או כל הפגישות?` ⚠️ Bug 2 | — |
| `invented_date` | `Which date did you mean?` | `לאיזה תאריך התכוונת?` | `¿A qué fecha te refieres?` |
| `invented_figure` | `Which amount did you mean?` | `לאיזה סכום התכוונת?` | `¿A qué importe te refieres?` |
| `unidentified_subject` | `Who should this go to?` | `למי לשלוח?` | `¿A quién debo enviarlo?` |
| **exhausted handoff** (invoices) | `I am still not sure what you meant, so I have not answered. You can do this on the invoices page.` | `אני עדיין לא בטוח למה התכוונת, ולכן לא עניתי. אפשר לעשות את זה בדף החשבוניות.` | `Todavía no sé a qué te referías, así que no he respondido. Puedes hacerlo en la página de facturas.` |
| **exhausted handoff** (contacts) | `… on the contacts page.` | `… אפשר לעשות את זה בדף האנשי קשר.` ⚠️ Bug 3 | `… en la página de contactos.` |
| **exhausted handoff** (no entity) | `I am still not sure what you meant, so I have not changed anything.` | `אני עדיין לא בטוח למה התכוונת, ולכן לא שיניתי כלום.` | `Todavía no sé a qué te referías, así que no he cambiado nada.` |

On Q-1 to Q-7 against these sentences: Q-1 ✅, Q-2 ✅ for our own vocabulary (see the edge case below on the owner's own stage labels), Q-3 ✅ for `unknown_filter_word` and `dropped_grouping` and not applicable to the rest, Q-4 ✅, Q-5 ✅ one question per turn, Q-6 ✅ for every production sentence above but **not enforced** (Bug 4), Q-7 ✅ — nothing refuses or blames, and the handoff is a statement rather than an apology.

### 7. The panel

Verified by reading `ChatCommandPanel.tsx` at its three chip call sites and the clarification branch. The change is additive in the shape §10 describes:

- `'clarification'` added to `ChatMessage['type']`; `clarificationOptions?: Array<{ value; label }>` added beside it; `clarificationOptions` added to the response type in `route.ts:318`.
- The `result.clarification` branch is a conditional whose **else is the original** `{ type: 'ai', content: result.clarification }`, so **the plain-text clarification path is byte-for-byte what it was** — and that is the path the flagship takes, since `invoices.status` offers nothing.
- `msg.type === 'understood'` (`msg.alternatives`, keyed `stepId.field.value`, `onPick` → `applyCorrection`) and `msg.type === 'choice'` (`msg.choice.options`, keyed `option.id`, `onPick` → `applyPick`) are **untouched** — no diff line falls inside either block.
- The new block renders the **existing** `UnderstoodMessage` with `text`, `chips`, `isHebrew`, `onPick`. No new component, no second chip style.
- **A chip tap sends the owner-facing label.** `onPick` looks the option up by `value` and calls `sendDirect(picked.label)`. Chips are keyed on `option.value` (SA-C-12 landed) and labelled with `option.label`, so the key is stable and the transcript stays in the owner's language. Confirmed end to end by probe A2: the reply `בוטלה` grounds `status eq cancelled` and the turn ships with 0 problems.

I wrote no test for this: adding a test file is a repo change, which this pass is not permitted to make. The existing suites over the panel's data path (`route.ask.test.ts`, `route.choice.test.ts`, `aChoiceCanBeToldApart.guard.test.ts`) all pass. **A manual browser check of the chip tap and of RTL rendering is still outstanding** and belongs to pass 2 or to the user's own look at the diff.

### 8. Issues found

#### Bugs (must fix before commit)

1. **Spanish ask templates do not agree with the catalog label they interpolate** — `lib/business-os/bizql/render/describeAsk.ts` — Severity: **Medium**
   The Hebrew `whichValue` and `HANDOFF` frames were deliberately made gender-free after LLM-3 found a masculine determiner on a feminine noun. The same fix was never applied to Spanish, and three Spanish frames carry gendered determiners or adjectives around an interpolated label whose gender the catalog does not record.
   - Measured: `No tienes un prioridad llamado "critical" para tareas.` → should be `una prioridad llamada`. Live on every feminine field label (`prioridad`, `fecha`, `etapa`, `moneda`), i.e. on much of the 33-field enum scope.
   - Measured: `¿Seguías refiriéndote solo a tareas con ese prioridad, o a todos?` → `esa prioridad`; and `o a todos` should be `o a todas` for `facturas` / `reservas` / `tareas`.
   - Measured: `¿Solo las que están enviada o vencida, o todas las facturas?` → `las que están` takes a plural adjective (`enviadas o vencidas`), and `todas las` is hardcoded feminine: rendered against a masculine entity it reads `todas las contactos`. Today `dropped_grouping` reaches `invoices` and `bookings`, both feminine in Spanish, so the article half is latent rather than live — but the number disagreement is live now.
   - Expected: a frame that holds whatever the catalog drops into it, as the Hebrew comment in this file already demands. Actual: masculine-only determiners and singular-only adjectives.

2. **Hebrew `inherited_filter` and `dropped_grouping` keep the agreement error the cycle fixed elsewhere** — `describeAsk.ts` — Severity: **Medium**
   - Measured: `התכוונת רק למשימות עם אותו עדיפות, או לכולם?` — `אותו` is masculine against the feminine `עדיפות` (should be `אותה`), and `לכולם` is masculine plural against `משימות` / `חשבוניות` (should be `לכולן`). This is the exact error class the `whichValue` comment says no parity test can see, in a frame that was not converted.
   - Measured: `רק נשלחה או באיחור, או כל החשבוניות?` and `רק מאושרת, או כל הפגישות?` — the term resolves to singular feminine labels against a plural subject.
   - Steps to reproduce: render `inherited_filter` on `tasks.priority`, and `dropped_grouping` on `invoices.status` / `bookings.status`, in `he`.

3. **The Hebrew handoff puts the definite article on the wrong word of a construct chain** — `describeAsk.ts` `HANDOFF` and `dropped_grouping.he` — Severity: **Medium**
   Measured: `אפשר לעשות את זה בדף האנשי קשר.` and `או כל האנשי קשר?`. `אנשי קשר` is a construct chain, so the article belongs on the second word: `בדף אנשי הקשר`, `כל אנשי הקשר`. It reads correctly for `חשבוניות`, `משימות`, `שירותים` and wrongly for `אנשי קשר` — which is the entity behind `unidentified_subject` and `inherited_filter`, i.e. the handoff an owner is most likely to meet. The `ה${p.many}` interpolation is the cause.

4. **AC-1 is not actually enforced for the one class that quotes free text** — `describeAsk.ts` `unknown_filter_word` — Severity: **Medium**
   `saidWord` is interpolated into the question with no shape check, and it is the model's literal rather than a catalog value. Measured questions:
   - `You do not have a status called "steps[0]" for invoices. Which did you mean?`
   - `You do not have a status called "{archived}" for invoices. Which did you mean?`
   - `You do not have a status called "semi_archived" for invoices. Which did you mean?`
   `askSentenceHasNoJargon.guard.test.ts` bans precisely `/steps\[/`, `/[{}[\]]/` and `/[a-z]+_[a-z]+/` in a rendered question, and passes only because its single production `saidWord` is `archived`. The nuance the fix should respect: a word the **owner** typed is theirs, and that guard's own comment says quoting it back is the rule rather than a concession — so the right fix is probably to refuse to quote a word whose shape is not word-like and fall back to the generic `whichValue` sentence, not to strip characters. What is not acceptable is §14's claim that "the Q-6 part is machine-checked by AC-1": for this class it is not.

5. **`inherited_filter` asks a binary question and offers chips for only one of the two answers** — `describeAsk.ts` `offeredValues` — Severity: **Medium**
   Measured, with a two-stage pipeline threaded in: `Did you still mean only the contacts with that stage, or all of them?` with chips `Customer | Lead`. The question offers two branches and the tappable affordance exists only for the narrowing one; "all of them" needs typing. The check exists because the inherited filter is suspect, so the one-tap path biases the owner toward keeping it. Either drop the chips for this class (it is in `OFFERS_VALUES` and the other three members genuinely ask "which value") or make the sentence a "which value" question.

6. **A fifth previously-shipping behaviour change is live and is not in the list QA was told to re-check** — `validatePlan.ts` `cuesFor` / `validateAskedGroupingNotDropped`; workplan §13, §15 — Severity: **Medium**
   SA-D-5 recorded this as advisory and nobody added it. Measured, both languages, no status filter in the plan:
   - "how many confirmed bookings do I have" → `dropped_grouping` → `Only the ones that are confirmed, or all bookings?`
   - "כמה פגישות מאושרות יש לי" → `dropped_grouping` → `רק מאושרת, או כל הפגישות?`
   Both shipped an answer before this cycle. §13 and §15 name two shipping-behaviour changes (`dropped_grouping` on `invoices.status`, the fan-out widening), §20 adds a third and a fourth (SA-C-1, since withdrawn, and this one). The count a reader can act on does not exist anywhere in the document.

7. **An unrelated change is in the same working tree and §19 does not name it** — `lib/business-os/bizql/mutate/MutateExecutor.ts` — Severity: **Medium** (for RM, not for Dev)
   6 added lines setting `askedByAPerson: true` on `sendInvoiceChase` when the sender is the owner, with a comment citing a different cycle's SA re-review. It is learning-loop / chaser-cadence work: neither slice 0 nor the needs-you booking-links body §19 names. On the current branch it would be swept into a chat commit. §19's three-item list should become four.

8. **SA's three blocking disclosure conditions are not in §13 or §15, and §7 now asserts the opposite of the code** — workplan §7, §13, §15 — Severity: **High** (process; it gates the measurement, which is why QA is naming it first rather than last)
   SA's re-review conditions 1 to 3 are explicitly "QA may run the measurement once conditions 1 to 3 are written into §13 and §15". Verified by grep and by reading both sections: none of the three is there.
   - **SA-D-1** — §13 row 1 still reads "a question on attempt 0, quoting their word" with no mention that the class keys on the owner's own spelling. The measured translated-token pairs (item 5c above) are nowhere in §13 or §15.
   - **SA-D-2** — §15's first inflation source still says "what this cycle changed for them is the words the owner reads", which asserts the frequency is unchanged. It is not: see item 5b. The instruction that the gate is read off the classes this cycle built is also absent.
   - **SA-D-3** — §13 row 4 still predicts scenario 4's outcome on "if two repairs do not fix it", and §7 still states, as a positive claim, "**And unchanged this cycle: the ask is still after two repairs** (`Planner.ts:860`), per SA-R-8 and SA-W-17." Two classes now ask at attempt 0 and any persisting class asks at attempt 1. **§7's sentence is false as written** and is the single most misleading line in the document for anyone reading it at the gate.
   Also unstated, and SA asked for one line on it (SA-D-10a): because the `unrepairable` branch sits above the soft gate, `problems.every(isSoftProblem)` is no longer the only route to a question. Measured — F1 reaches a question with `allSoft === false`.

#### Performance issues (should fix)

1. **`validateSemanticTermNotBypassed` pushes one descriptor per value, not one per field.** "show me tasks I need to do today" with `status in [pending, in_progress]` produces two problems and two `ungrounded_filter_value` descriptors with the **same** `askKey`. `chooseAsk` picks the first, so the owner sees one question and nothing is wrong on the surface — but the per-class false-ask counts will over-count a multi-value `in` filter as two asks where the owner was asked once. Worth a line when pass 2 reads the numbers, since `tasks.status` is one of the measured sentences.

#### Edge cases (nice to fix)

1. **`status in []` ships silently.** `validateFilterCannotMatch` reads only `neq` and `not_in` (`validatePlan.ts:2633`), so an empty `in` list produces **zero problems and zero asks** and answers "0" by construction — the outcome `impossible_filter` exists to stop. `not_in` over every value **is** caught; `eq X and neq X`, `eq X and eq Y` and `in [a] and not_in [a]` all reach a question by other routes (verified). Only the empty list escapes.
2. **The owner's own pipeline labels appear inside English and Spanish questions.** With a Hebrew-labelled `crm_pipeline_stages`, an `inherited_filter` question in `en` renders with the chip `לקוח`. AC-5's "no mixed-language sentence, including the offered values" reads as violated; the counter-argument is that a label the owner configured is their word, which is the same exemption the jargon guard grants a word they typed. Recording the tension rather than filing it as a defect.
3. **Hebrew `unknown_filter_word` drops the possessive.** `אין סטטוס בשם …` is "there is no status named", where the English is "**You** do not have a status called". `אין לך סטטוס…` would match. Cosmetic.
4. **`ToggleLeft` / `ToggleRight` are still unused imports** in `ChatCommandPanel.tsx:5` (SA-C-6, slice 0's, not fixed).
5. **Comment and §3.1 drift on the class count.** `ASK_CLASSES` now has **eight** entries; `ConversationMemory.ts`'s `MAX_ASKED` comment says "there are five ask classes", §3.1's code block lists five, and §7's table is headed "Five ask classes, carried by seven prefixes" against the shipped nine prefixes. Nothing behaves wrongly; a reader is misled.

### 9. What is still pending (pass 2)

AC-15 (false-ask counts per class per language, with the three exclusions reported separately), AC-16 (repair rate, calls per turn, summed latency, cold, `--runs=3`), AC-17 (the eval delta against `pass 72 / flaky 4 / fail 14 of 90`, every difference named, ±3 noise band), AC-18, the SA-R-8 ask-turn latency split, and the plan-cache entry count taken before the run (C-I). The harness instrumentation for all of it is in place and was read rather than run: `judgeAsk` keys its verdict on `assertPlan(expect, suppressedSteps)` exactly as Q-B defines it, the model's own channel is tagged `askClass: 'model'` and counted on its own line (LLM-4 landed), and the counts are keyed by `language + askClass + verdict` (SA-C-4 landed). The manual browser check of the chip tap and RTL also belongs to pass 2.

### Final Status

- [ ] All acceptance criteria pass — ready for commit
- [x] **PASS WITH BUGS.** The mechanism works: the test claim reproduces exactly (66 / 910), the happy path still answers on five sentences including the recorded incident one, the failure path asks at attempt 0 with the owner's word, all nine of LLM-3's Hebrew rows now ground, targets 1, 2 and 3 are fixed deterministically, SA-C-1 is genuinely dissolved and SA-C-2's nesting hole is genuinely closed. Eight bugs are open: one High (Bug 8, SA's own three gating disclosures are not in §13/§15 and §7 contradicts the code), six Medium (three grammar clusters in the Hebrew and Spanish copy, one unenforced AC-1 path, one mismatched chip affordance, one undisclosed behaviour change) and one Medium for RM (Bug 7, a third unrelated change in the tree). None of the Medium bugs is in the decision logic; five of the six are in the sentence the owner reads, which is what slice 1 is for. **The golden-set figures are pending and will be appended as pass 2.**

---

## Commit Info

*To be populated by RM.*

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | Created | Dev. Workplan for slices 1 and 2, folding in SA-R-1 to SA-R-7 and SA-R-13 and the Q-A / Q-B / Q-C / decision-8 rulings. Includes four live planner probes taken before planning (SA-R-10), which changed the shape of the F-2 check, found two further deterministic holes, and produced seven recorded contradictions with the brief, the requirement and the SA review. SA-R-6 decided: thread the already-loaded labels, do not scope the field out. Status Planning, awaiting SA workplan review. |
| 2026-12-09 | SA workplan review | SA. Approved with conditions: ten blocking findings (SA-W-1 to SA-W-10), ten advisory, rulings closing Q-1 to Q-5, and five conditions. All seven of Dev's contradictions upheld; SA withdrew its own SA-R-5 arithmetic and kept the rule. |
| 2026-12-09 | Implemented | Dev. T2 to T18 built on `fix/one-chat-stack`, nothing committed. 5 ask classes carried by 7 prefixes; `validatePlanWithAsks` added beside an unchanged `validatePlan`; three new checks (per-field grounding, impossible filter, our own figure as a filter) and three widenings (`saidIt` phrases, `containsCalendarDate` timestamps, the fan-out licence); the sentence built in `render/describeAsk.ts`; `asked` keys in `ConversationContext`; chips on a clarification through the existing component. 7 test files, 91 new assertions. Targeted run: `lib/business-os/bizql` + `app/api/business-os/chat-v4`, **65 suites / 852 tests pass**, including every pre-existing suite over the changed files. Four deviations from the plan recorded in §12. |
| 2026-12-09 | SA code review | SA. Approved subject to three conditions (SA-C-1 reworded fixture, SA-C-2 nested fan-out predicate, SA-C-3 false-ask sources in §15), ten advisory, and a recorded judgement on all four of Dev's deviations. Independently reproduced the test claim and confirmed zero comment lines lost. |
| 2026-12-09 | Two independent reviews | A second architect (ARCH-1 to ARCH-13) and an LLM-engineering specialist (LLM-1 to LLM-13), separately and without seeing each other's work, both measured F-2's premise as wrong and converged on the same replacement signal. Both reproduce the brief's figures; both would keep the rest of the diff. |
| 2026-12-09 | F-2 rebuilt, Hebrew fixed | Dev, second round. F-2's premise replaced by the schema's own refusal of the owner's word (`unknown_filter_word`, asked on attempt 0, with `saidWord` filled); its remains re-scoped to `inherited_filter` on four conditions; `impossible_filter` given its own class. Hebrew matcher made script-aware (two clitics, one character of slack), phrase arm rebuilt token-wise after the new inverse guard caught what the boundary fix broke, Hebrew copy made gender-free. Model-question channel keyed, tagged and counted. Repair envelope separated soft from invalid. ARCH-4, SA-C-1, SA-C-2, SA-C-3, SA-C-7, SA-C-11, SA-C-12, ARCH-7, ARCH-10, ARCH-12, LLM-4, LLM-5, LLM-6, LLM-8, LLM-12, LLM-13 all landed; four items declined with reasons in §20.6. 8 test files, 66 suites / 910 tests pass. Status Code Complete, second round. |
| 2026-12-09 | Conditions folded in | Dev. SA-W-1 (seven unique stable prefixes, `steps[` never used, §7 table), SA-W-2 (prefix reachability and non-overreach guard), SA-W-3 (`suppressedSteps` on `PlanAsk`, `debug.suppressedPlan` never `debug.plan`), SA-W-4 (F-2 scoped to `enumValues` or `enumSource` fields), SA-W-5 (missing vocabulary is a skip, not an ask, and my "fails permissive" reasoning was backwards), SA-W-6 (T7 reads the top-level conjunction, never `flattenWhere`), SA-W-7 (`asked` cleared where `pendingQuestion` is), SA-W-8 (F-5 scoped to the fan-out recipient set; `ambiguous-update` is fixed by T9), SA-W-9 (two shipping-behaviour changes, not one), SA-W-10 (offerability tests the label directly, not through `labelOf`). Conditions 2 to 5: Q-1 to Q-5 recorded closed, three named follow-ups moved to §17, §13's arithmetic corrected to four expected green, §15 states what the gate rests on. Status In Progress. |
