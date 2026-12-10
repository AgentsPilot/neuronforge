# Requirement: Business OS Chat, Ask When Unsure (Slices 1 and 2)

> **Last Updated**: 2026-12-09

**Created by:** BA
**Date:** 2026-12-09
**Status:** Draft (awaiting SA requirement review)

## Overview

When the Business OS chat does not have enough information in the owner's sentence to answer correctly, it currently guesses, and the guess is indistinguishable from a fact by the time it reaches the owner. This requirement covers two slices of the shared brief: the chat must **ask the owner a real question, in their own language**, instead of returning the validator's internal problem string (slice 1), and it must **ask when it has filled in a value the owner never said** rather than answering on that value (slice 2). Nothing else in the brief is in scope. The work is additive: no existing screen, route or component is replaced, and the check that decides whether to ask is deterministic and costs no model call.

Shared brief for this cycle: `/Users/yaelomer/.claude/plans/let-s-pause-the-new-enumerated-quail.md` (sections 1, 2, 3, 4, 5, 6, 7, 8). This requirement does not re-derive it.

---

## Table of Contents

1. [The problem, in owner-facing terms](#1-the-problem-in-owner-facing-terms)
2. [Why this is serious](#2-why-this-is-serious)
3. [Scope](#3-scope)
4. [Decisions already taken](#4-decisions-already-taken)
5. [The accepted trade-off](#5-the-accepted-trade-off)
6. [User stories](#6-user-stories)
7. [Slice 1: the clarification is a real question](#7-slice-1-the-clarification-is-a-real-question)
8. [Slice 2: ask when it guessed](#8-slice-2-ask-when-it-guessed)
9. [What a good clarification question is](#9-what-a-good-clarification-question-is)
10. [Constraints](#10-constraints)
11. [Non-functional requirements](#11-non-functional-requirements)
12. [Measurement](#12-measurement)
13. [Acceptance criteria](#13-acceptance-criteria)
14. [Non-goals and out of scope](#14-non-goals-and-out-of-scope)
15. [Risks](#15-risks)
16. [Open questions](#16-open-questions)
17. [Notes on integration points](#17-notes-on-integration-points)
18. [SA Requirement Review](#sa-requirement-review)
19. [Change History](#change-history)

---

## 1. The problem, in owner-facing terms

The chat does not break. It does not crash, time out, or produce a broken plan: across 400 production calls there were zero transport failures. Every wrong answer it has given was a perfectly well-formed, schema-valid plan. That is exactly what makes it hard to trust, and why earlier rounds of work left it feeling half finished: there is no error message to chase.

What actually happens is that the owner's sentence leaves something undetermined, the chat picks one reading without saying so, and then reports the result as fact. These are real recorded failures:

| The owner asked | The chat did | What the owner saw |
|---|---|---|
| "Who owes me money?" | dropped a filter between understanding the question and running it | "Nobody owes you anything." Thirteen people owed money. |
| "Show me archived bookings." | decided "archived" meant `cancelled`, because the business has no archived state at all | A list of cancelled bookings, presented as the archive. |
| "How much does he owe?" | read "owe" in the opposite direction | Money received, labelled as money owed. |
| "Set the due date to 30 October." | chose a year the owner never said | A due date in 2023. |
| "How much does Ofir owe?" | printed a currency that was not in the data | `2,050.00 $ ש"ח`, two currency symbols on one amount. |

In none of these cases was the platform missing the concept. Both directions of "owe" are modelled. The filter existed. The date field existed. The chat's own reference material is complete: it carries 25 entities, 287 fields, 66 actions, every legal value, and this owner's own configured values. The failure is never "the chat did not know what the platform has". It is "the chat did not know what the owner meant, and answered anyway".

There is a second, smaller version of the same problem. Occasionally the chat does notice it is unsure, and in those cases it already sends the owner a message. But the message it sends is the internal note the software wrote to itself, for example "a declared grouping was bypassed". The owner cannot act on that sentence, and cannot tell whether they are being asked something or told something. Worse, that internal note is then saved as the question the chat is waiting on an answer to, so it is fed back into the next request as if it were part of the conversation.

---

## 2. Why this is serious

- **A wrong answer about money is acted on.** "Nobody owes you anything" is a sentence an owner stops chasing after. A chat that is silently wrong about thirteen debtors is worse than a chat that cannot answer the question, because the owner has no signal to go and check.
- **The owner cannot tell a guess from a fact.** Every answer arrives with the same confidence. There is no way to tell the correct answer and the invented one apart from the outside.
- **It gets worse as the product grows.** The share of turns that needed an internal repair has gone 7%, 38%, 59%, 70%, 73% month over month, now 3.00 model calls per turn. Every entity added multiplies the number of answers that are valid but wrong. Growing coverage before the chat can tell a guess from a statement makes it more confidently wrong in proportion to the coverage added.
- **Trust does not recover gracefully.** One confidently wrong money answer costs more owner trust than a dozen clarifying questions.

---

## 3. Scope

| Slice | In scope | Not this cycle |
|---|---|---|
| **1** | Every clarification the chat sends an owner is a real, owner-facing question, built from catalog labels, in the owner's language. The raw internal problem string is never shown and never stored as the pending question. | — |
| **2** | When the chat has filled in a value the owner never said, it asks which they meant instead of answering. Four families: guessed date, guessed enum or filter value, dropped filter, invented threshold. | — |
| 0 | Already done (dead stacks deleted), not re-opened here. | out |
| B | Baseline measurement. Runs alongside; gates the "did it work" claim, not this document. | out |
| 3, 4, 5, 6, 7 | Handoff, "what needs me today", wider forms, automations, seam closing. | **out** |

Slices 4, 5 and 6 grow the catalog and are gated behind a re-measurement after this cycle. This requirement must not be read as authorising any of them.

---

## 4. Decisions already taken

Recorded with the user. These are requirements, not options, and are not re-opened by this cycle.

| # | Decision |
|---|---|
| D-1 | **Additive.** No existing UI is replaced or changed. Where the chat cannot do something, it degrades to "open the page". |
| D-2 | **Latency is the ceiling. Cost is not a constraint.** Cost per owner question is about $0.004, all-time spend across every user is $3.47. Cost optimisation is explicitly excluded. |
| D-3 | **When unsure, the chat converses**, in plain language, until it has the right answer. Never a refusal, never a silent guess, never internal jargon. |
| D-4 | **Data, not configuration.** The chat operates on business data: queries and actions. Settings, tax, Stripe, intake forms, the owner's plan and credits stay in the UI, permanently. |
| D-5 | **Handoff with a working link** when something belongs in the UI. (Mechanism is slice 3, not this cycle; this cycle must not block it.) |
| D-6 | **Ask first whenever unsure.** This is the rule that makes slice 2 legitimate even when asking is sometimes unnecessary. |

---

## 5. The accepted trade-off

The user has accepted, in advance, that:

> The chat will ask where it used to answer instantly, and some of those questions will look like things it should have known.

This is the intended behaviour of this cycle, not a regression. Nobody reviewing, testing or demoing this work should file "it asked me something obvious" as a defect on its own. The measurement that matters is **whether the answers are right**. The separate question of how often it asks unnecessarily is a number to be produced and looked at (section 12), not a bug count.

What *is* a defect: a question the owner cannot understand, a question in the wrong language, a question that leaks internal vocabulary, or a question asked where the owner's sentence plainly contained the answer.

---

## 6. User stories

- As an owner, when my sentence was ambiguous, I want to be asked a short question I can answer, so that the answer I finally get is correct.
- As an owner, I want to be asked in the language I wrote in, so I do not have to read English to use my own business.
- As an owner, I never want to be shown the software's internal notes to itself, because I cannot tell whether that is a question or an answer.
- As an owner who used a word the business does not have ("archived"), I want to be told which states do exist and asked to pick, instead of being quietly given a different list under my own word.
- As an owner who asked who owes me money, I would rather be asked one question than be told nobody owes me anything when thirteen people do.
- As an owner, when there are only a few possible answers, I want to see them offered, so that answering costs one tap.
- As the product team, we want to know how often the chat asks when it would have been right anyway, so the next cycle can be decided on evidence.

---

## 7. Slice 1: the clarification is a real question

The conversational machinery already exists: pending-choice, pending-fill and confirmation stores, a plain-language "Understood: ..." line with one-tap correction chips, and a record of which chips owners tap. **What is missing is the sentence.**

| ID | Requirement |
|---|---|
| S1-R1 | Every problem class that can cause the chat to stop and ask has an owner-facing question written for it, in the owner's language, built from the catalog's own labels the way the existing field descriptions already are. |
| S1-R2 | The owner never sees the internal problem string. Not as the message, not appended to it, not as a parenthetical, not as a fallback when no question is defined for a class. |
| S1-R3 | A problem class with no owner-facing question is not allowed to ship. Where no sentence exists, the fallback must itself be an owner-facing sentence, and the gap must be visible to the team (test failure), not to the owner. |
| S1-R4 | The raw problem string is **never** stored as the pending question. Storing it feeds internal vocabulary back into the next request as if the owner had said it. |
| S1-R5 | What is stored as the pending question is the owner-facing question that was actually shown, so that the owner's reply is interpreted against the question they read. |
| S1-R6 | The internal problem string is kept, in logs and in the debug payload. It is useful for diagnosis and only there. This cycle must not delete it. |
| S1-R7 | The clarification renders through the existing chat message and chip path. No new surface, no new panel, no change to any existing component's contract (D-1). |

---

## 8. Slice 2: ask when it guessed

Today the chat's checks ask "is this plan legal?" and the answer for every one of the failures in section 1 is yes. The missing check is "did the owner actually say this?". Four families, in order of measured damage:

| # | Family | Current state | Required behaviour |
|---|---|---|---|
| F-1 | **Guessed a date** | 18 of 40 examined failures, the largest single class. Partly cured already by date anchoring. | Where the date still cannot be derived from what the owner said, ask which date or which year they meant. |
| F-2 | **Guessed an enum or filter value** | **The largest open hole.** "archived" became `cancelled`. A prompt-wording fix scored 0 of 3 and is recorded in the code as "Do not try that again". | If a filter or enum value was not said by the owner and is not one of their own configured values, ask which they meant, and offer the values that do exist when there are few enough to offer. |
| F-3 | **Dropped a filter** | Ships today as a soft problem: the plan runs anyway and the owner is told the result. This is the "nobody owes you anything" failure. | Under D-6 this becomes a question, not a shipped plan. The soft-problem list is re-assessed in this cycle. |
| F-4 | **Invented a threshold** | A check catches the known shape. | The outcome of that check is an owner-facing question, not a silent correction and not a refusal. |

| ID | Requirement |
|---|---|
| S2-R1 | For F-1 to F-4, when the check fires the chat returns a question and runs nothing. It does not answer on the guessed value and then mention the uncertainty. |
| S2-R2 | The check for F-2 and F-3 is **deterministic**, performed in the validator, modelled on the existing grounding helper that already does exactly this job for write values. See [Constraints](#10-constraints): this is not a suggestion. |
| S2-R3 | Where the set of real values is small enough to show, the question offers them, using the catalog's owner-facing labels, as one-tap choices. Where it is too large, the question asks without listing. The threshold is a single named constant, set once, not per family. |
| S2-R4 | A value the owner *did* say, or that is one of their own configured values, is never questioned. Grounding means "traceable to the owner's sentence or the owner's own data". |
| S2-R5 | The owner's answer to the question resolves the turn without them having to retype the original request. |
| S2-R6 | The four families are not assumed to be exhaustive. They came from examining 40 failures. The design must let a fifth family be added as one more grounded check, without reworking the asking mechanism. |
| S2-R7 | This slice must report how often the chat asks when it would have been right. See [Measurement](#12-measurement). |

---

## 9. What a good clarification question is

These are product qualities of the sentence the owner reads, and they are testable. They are not implementation notes.

| ID | Quality | Meaning |
|---|---|---|
| Q-1 | **Plain language** | A sentence a non-technical business owner reads once and can answer. No instruction manual, no explanation of why the chat is unsure. |
| Q-2 | **The owner's own language** | Hebrew in, Hebrew out. English in, English out. Never a mixed-language sentence, never a Hebrew question with an English label inside it. |
| Q-3 | **Names what could not be resolved** | In the owner's own words where they used one. For "show me archived bookings", the question refers to "archived", the word they used. |
| Q-4 | **Offers the values that exist** | When there are few enough, the real options are listed with their owner-facing labels, tappable. |
| Q-5 | **One question** | One thing is asked at a time. Not a list of everything the chat was unsure about. |
| Q-6 | **Never contains a field name, operator, or step index** | No `status`, no `eq`, no `is_not_null`, no `steps[0]`, no `BizQL`, no entity key, no JSON. |
| Q-7 | **Never blames the owner and never refuses** | It is a question, not an error and not "I cannot do that". |

Illustrative, for review only. Exact copy is Dev's to write and QA's to read:

> You do not have an "archived" state for bookings. Did you mean cancelled, completed, or no-show?

> I can see two due dates that fit "30 October". Did you mean this year or next?

---

## 10. Constraints

| # | Constraint | Why it is binding |
|---|---|---|
| C-1 | **The fix for the guessed-enum and grounding families must be deterministic, in the validator, modelled on the existing grounding helper for write values.** A prompt-rule fix is **forbidden** for these families. | It has been tried and measured as a failure twice. One attempt scored 0 of 3 and is recorded in the code as "Do not try that again". The other made the model start emitting a literal placeholder as a service name. The brief names reaching for a prompt rule as the single biggest risk of this cycle: a team that tries prompting first will spend the project relearning what the comments already record. |
| C-2 | **No test may reach the network, and no part of the decision to ask may require a model call.** | A deterministic check costs zero tokens and cannot flake. It must be provable with the model provider unavailable. |
| C-3 | **Latency is the ceiling. Cost is not a constraint.** | Conversation mode adds turns, not tokens per turn, and the cached prompt prefix means a clarification turn is cheap. Worst case is about +33% calls per resolved question, roughly $1/month more for a very heavy owner. No proposal in this cycle may be justified or rejected on cost. |
| C-4 | **Additive only.** No existing UI is replaced or changed, no route is removed or renamed, no existing component contract changes. | D-1. |
| C-5 | **Do not tidy the comment corpus.** Every guard in the chat's validator names the production incident that created it. Those comments are the architecture document for this area. | A refactor that strips them destroys more than it saves, including the two records that make C-1 enforceable. |
| C-6 | **Do not shrink or re-scope the planner prompt.** | Loading everything fully cached beats per-question scoping, measured. A mis-scope causes exactly the failure class this cycle fixes. |
| C-7 | **Do not reach for strict structured output.** | Wired and measured worse: repair rate went 45% to 58%. |

---

## 11. Non-functional requirements

| Area | Requirement |
|---|---|
| **Performance** | A clarification adds at most one extra conversational turn per resolved question. The grounding checks themselves add no model call and no measurable latency. Summed latency per turn is recorded before and after; a material increase is a finding to report, with the figure, not something to discover later. |
| **Security** | No change to the tenant isolation already in place. Every query behind a clarified answer stays scoped to the owner's `user_id`. A question must never reveal a value, a name or a count from another business when offering "the values that exist". |
| **Accessibility** | The question and its offered values use the existing chat message and chip components, so keyboard and screen-reader behaviour is inherited unchanged. Offered values are real text, never colour or position alone. Hebrew questions render right-to-left correctly. |
| **Observability** | Each ask records which family fired and which problem class, so the false-ask number in section 12 can be produced per family rather than as one blended figure. |
| **Logging** | Structured Pino logging, no `console.*`, errors as `{ err }`, request handlers carry the correlation id. |
| **Internationalisation** | Owner-facing strings are catalog-label driven and exist in both supported languages. No cross-language name matching is introduced: a Hebrew request deliberately does not match a Latin-script record, and that refusal is correct. |

---

## 12. Measurement

The baseline is recorded **cold, before any behaviour change**, by slice B: `npm run eval:chat -- --no-cache --runs=3`. `--no-cache` is mandatory. On a warm suite most scenarios are served from the plan cache and never reach the model, and any prompt change invalidates that cache, so a warm before-and-after compares a cold run against a warm one. That has already produced one wrong conclusion.

| Metric | Source | Status before this cycle |
|---|---|---|
| Model calls per turn | `token_usage`, `feature='business-os-chat'`, grouped by `session_id` | 3.00 |
| Share of turns with a repair row | same, `activity_type='repair'` | 73% |
| Summed `latency_ms` per turn | same | to be recorded by slice B |
| Pass / flaky / fail of the 81 eval scenarios | `npm run eval:chat` | unknown, which is why slice B exists |
| **False-ask rate** | **new, defined by this cycle** | **never measured** |

**The false-ask rate is a new metric.** It is the share of asks where the chat would have been right had it simply answered. It has never been measured by anyone, and this requirement deliberately **asserts no target for it**. The deliverable is the number, its definition, and the method used to get it, reported in the workplan's QA report. It is reported per family where the data allows.

Why it matters: a check that asks when unsure also asks when it was about to be correct. If that ratio turns out to be high, owners experience interrogation about things the chat already knew, which reads as worse even when the answers are more correct. The number is what the gate after this cycle is decided on.

Reading results:
- The single-run noise band is **at least ±3 scenarios**. A smaller difference is not a result.
- Flaky is reported separately from failing.
- When a scenario fails, check first whether the expectation went stale or the account lacks the data. Of 26 failures examined on 2026-09-26, only about half were real defects.
- The two known-flaky Hebrew scenarios are the measurement, not a broken guard. They must not be "fixed" by weakening their assertions.

---

## 13. Acceptance criteria

Each is independently testable. AC-1 to AC-5 are the minimum the brief already agreed.

**Slice 1: no jargon, a real question**

- [ ] **AC-1** No clarification returned by the chat route contains validator phrasing. A guard test asserts that no returned `clarification` matches any of `steps[`, `BizQL`, a bare operator token (`eq`, `is_not_null`), a raw entity or field key, or JSON punctuation. The guard runs over every problem class, in both languages.
- [ ] **AC-2** Every problem class that can produce a clarification has an owner-facing question defined, in both supported languages. A parity test enumerates the problem classes and fails if any one has no question, so a new class cannot ship without a sentence.
- [ ] **AC-3** The raw problem string is never stored as the pending question. A test asserts that what is persisted as `pendingQuestion` is the owner-facing question that was shown, and that the raw string appears nowhere in the stored conversation state or the next request's prompt.
- [ ] **AC-4** The raw problem string is still available in the log line and the debug payload for the same turn. It was kept, not deleted.
- [ ] **AC-5** A clarification asked in Hebrew is entirely in Hebrew, and one asked in English entirely in English. No mixed-language sentence, including the offered values and their labels.
- [ ] **AC-6** Every clarification satisfies Q-1 to Q-7 (section 9). QA reads the actual sentence produced for every problem class, in both languages, and records them in the QA report. The Q-6 part is machine-checked by AC-1.

**Slice 2: ask when it guessed**

- [ ] **AC-7** The `filter-on-impossible-status` scenario returns a question, not an answer. Specifically it must not return "you have 1 invoices in the archive" or any answer that presents a different status under the owner's word.
- [ ] **AC-8** Each of the four families produces a question rather than a guess, with at least one deterministic test per family: F-1 guessed date, F-2 guessed enum or filter value, F-3 dropped filter, F-4 invented threshold.
- [ ] **AC-9** The F-3 case behind "nobody owes you anything" returns a question instead of a shipped plan, and the soft-problem list no longer ships a dropped declared filter as an answer.
- [ ] **AC-10** A value the owner did say, and a value that is one of the owner's own configured values, are **not** questioned. Tested in both directions, so the check cannot pass by asking about everything.
- [ ] **AC-11** When the real value set is small enough, the question offers those values using owner-facing labels; when it is larger than the threshold, the question asks without enumerating. Both sides of the threshold are tested.
- [ ] **AC-12** Answering the question resolves the turn: the owner's original request completes without them retyping it. Tested on the `filter-on-impossible-status` path end to end.
- [ ] **AC-13** The decision to ask is deterministic. A test proves the F-2 and F-3 checks reach their verdict with the model provider mocked to be unavailable, and no test reaches the network.
- [ ] **AC-14** No prompt rule was added for the enum or grounding families. The diff contains no new planner prompt wording aimed at F-2 or F-3 (C-1). SA confirms this in code review.

**Measurement and non-regression**

- [ ] **AC-15** The false-ask rate is defined, instrumented and measured over a cold eval run, and reported per family in the QA report. **No target is asserted.** A report that omits the number does not satisfy this criterion; a number outside anyone's expectation does.
- [ ] **AC-16** Repair rate, model calls per turn and summed latency per turn are re-measured cold (`--no-cache --runs=3`) against the slice B baseline and reported with the figures.
- [ ] **AC-17** Eval scenarios that passed at baseline still pass, or every difference is listed and explained, respecting the ±3 noise band. Flaky is reported separately from failing.
- [ ] **AC-18** The two known-flaky Hebrew scenarios keep their original assertions. Weakening either is a failure of this criterion.
- [ ] **AC-19** Additive: no existing UI component, route or contract was replaced or renamed, and nothing that worked before this cycle now requires a clarification to reach the same correct answer it already gave.
- [ ] **AC-20** No comment recording a past production incident in the chat validator was removed or reworded (C-5).

---

## 14. Non-goals and out of scope

**"Run any activity from the chat" is not the goal of this cycle, and is not the goal of the plan.** Coverage today is about 48 of roughly 120 owner-facing actions, and the full plan takes that to roughly 90. The remainder is permanently excluded by decision D-4, not deferred. "Any activity from the chat" must not be written into this or any later requirement as a target.

| Not in this cycle | Why |
|---|---|
| **Settings, tax, Stripe, intake forms, the owner's plan and credits** | **Permanently excluded by the user's own decision D-4.** The chat operates on business data. Configuration stays in the UI. This is not a backlog item. |
| Cost optimisation | Measured and fine. Explicitly excluded. |
| Per-question catalog scoping | Measured worse than loading everything, and mis-scoping causes the exact failure class this cycle fixes. |
| Strict structured output | Wired and measured worse. |
| Any prompt-rule fix for the enum or grounding families | Tried and failed, twice, both recorded in the code. C-1. |
| Slice 3, restoring handoff with a working link | Next, not now. This cycle must not block it. |
| Slice 4, "what needs me today" | Behind the measurement gate. |
| Slice 5, wider forms on what already exists | Behind the measurement gate. |
| Slice 6, automations as data | Behind the measurement gate. |
| Slice 7, parity test, the currency default, the dead plan cache | Not this cycle. The `2,050.00 $ ש"ח` bug stays open and is named here only so nobody treats it as part of slice 1. |
| Entitlement gating of the chat | Entitlements are in shadow mode and nothing is gated. Turning that on would make the chat all-or-nothing by plan, which is a separate product decision. |
| Mounting the chat panel on more pages | Part of slice 3. |

---

## 15. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | **Someone reaches for a prompt rule** for the enum or grounding families. The brief calls this the single biggest risk of the cycle. | C-1 is a constraint, AC-14 is an acceptance criterion, and the SA review gate must confirm it survived. |
| R-2 | **False asks make the chat feel worse** even though answers are more correct. | Measured, not guessed: AC-15. The number decides the next cycle. The trade-off in section 5 is already accepted, so the number is information, not a verdict. |
| R-3 | **The four families may not be all of them.** They came from 40 examined failures; a fifth family outside that sample would not have shown up. | S2-R6: adding a family must be adding one more check, not reworking the mechanism. |
| R-4 | **The comment corpus is the architecture document** for this area, and a tidy-up would destroy it. | C-5, AC-20. |
| R-5 | A warm eval run is compared against a cold one and the wrong conclusion is drawn. It has happened once. | `--no-cache` is mandatory in section 12 and in AC-16. |
| R-6 | Latency grows without anyone noticing, because cost is explicitly not watched this cycle. | Latency is the ceiling (C-3) and is measured in AC-16. |

---

## 16. Open questions

- [ ] **Q-A** How small is "few enough to offer" (S2-R3)? BA's suggested resolution: offer up to 5 values as chips, and above that ask without listing. One named constant, reviewed by SA. (raised by: BA | status: for SA)
- [ ] **Q-B** How is the false-ask rate actually computed (AC-15)? BA's suggested resolution: for each ask raised during the cold eval run, compare the plan that would have shipped against the scenario's expected plan; if they match, the ask was a false ask. This reuses the eval's existing plan assertions and needs no new judgement call. If SA sees a cheaper method, take it, but the definition must be written down before the measurement, not after. (raised by: BA | status: for SA)
- [ ] **Q-C** Does re-assessing the soft-problem list (F-3) change any behaviour outside the dropped-filter case? BA's suggested resolution: treat each remaining soft problem individually under D-6, and list in the workplan any whose behaviour changes, so QA knows what to re-check. (raised by: BA | status: for SA)
- [ ] **Q-D** When the owner answers a clarification with something that still does not resolve, how many times may the chat ask before it hands off to the UI? BA's suggested resolution: ask at most twice on one turn, then hand off with a link once slice 3 exists, and until then say plainly which page to open. (raised by: BA | status: for SA)

---

## 17. Notes on integration points

Paths are for orientation. Line numbers come from the shared brief as found on 2026-12-09 and Dev must re-check them rather than trust them.

| Area | File | Involvement |
|---|---|---|
| The plan check that must learn to read the sentence | `lib/business-os/bizql/planner/validatePlan.ts` | Where the deterministic grounding checks for F-2 and F-3 live (C-1). Already reads the message for absolute dates, fabricated thresholds, ratios and authorisation scope, and already grounds write values. |
| The one-entry ask-instead list | `lib/business-os/bizql/planner/validatePlan.ts` | Today it covers exactly one problem. Its own comment motivates the list with the "archived to cancelled" case, which was never added to it. |
| Where the raw problem string becomes the clarification | `lib/business-os/bizql/planner/Planner.ts` (~:920) | S1-R1, S1-R2. |
| Where the raw problem string becomes the pending question | `app/api/business-os/chat-v4/route.ts` (~:1622) | S1-R4, S1-R5, AC-3. |
| Owner-facing sentence building from catalog labels | `lib/business-os/bizql/render/describePlan.ts`, `lib/business-os/bizql/planner/catalogPrompt.ts` | The existing pattern for turning catalog entries into owner-facing words. |
| Existing conversational machinery to reuse, not rebuild | `lib/business-os/bizql/mutate/PendingChoiceStore.ts`, `PendingFillStore.ts`, `ConfirmationStore.ts`, `lib/business-os/bizql/planner/VerifiedQuestions.ts` | Already stores a pending choice, already offers one-tap chips, already learns from which chip was tapped. |
| Conversation state across turns | `lib/business-os/bizql/memory/ConversationMemory.ts` | What the pending question re-enters. |
| The owner-facing surface | `components/business-os/ChatCommandPanel.tsx` | Renders the question and chips. Additive only (C-4). |
| The golden set | `tests/business-os-chat/scenarios.json`, `run-eval.ts`, `seed-fixture.ts` | `filter-on-impossible-status` lives here (AC-7). Hebrew scenarios need Hebrew-named contacts. |
| Guards | `lib/business-os/bizql/__tests__/` | Where AC-1, AC-2, AC-13 and AC-20 guards belong, alongside the existing incident-named guards. |
| Measurement | `token_usage` where `feature='business-os-chat'` | Calls per turn, repair share, `latency_ms`. |

Unaffected and must stay unaffected: tenant isolation, the prompt prefix order pinned by `prompt-prefix.test.ts`, the currency honesty rules, and every surface outside the chat panel.

---

## SA Requirement Review

**Reviewed by SA — 2026-12-09**
**Status:** 🔄 Revision Required (conditions below are all small and local; none changes the shape of the cycle)

Read for this review: the shared brief in full, this requirement in full, `validatePlan.ts` (2,923 lines, the grounding and soft/ask machinery in detail), `Planner.ts` (the cache-validate path and the `askInstead` branch), `app/api/business-os/chat-v4/route.ts` (the clarification branch), `catalogPrompt.ts` (`renderField`, `renderCatalogForPrompt`, `loadUserEnumLabels`, `mentions`), `describePlan.ts` (`describeFilters`, `describePlan`), `ConversationMemory.ts`, `PendingChoiceStore.ts`, `resolveTarget.ts`, `defaultScope.ts`, `MutateExecutor.isGroundedIn`, `catalog.ts` (every enum declaration), `ChatCommandPanel.tsx`, and `tests/business-os-chat/`.

**Verdict in one line.** The requirement is architecturally right, the deterministic constraint survived, and nothing here is over-engineered. Six things are wrong in detail and would each cost a rework cycle if Dev discovered them mid-implementation. Those are blocking. The rest is advisory.

### Headline: the deterministic-check constraint survived — with one wrong name in it

C-1 is binding, correctly placed, and backed by AC-14 and R-1. It forbids the prompt route for F-2 and F-3 in the right words. **It names the wrong helper**, and that is SA-R-1. Nothing else about C-1 needs to change: it stays a constraint, not a suggestion.

For code review, AC-14 is strong enough **as a verdict** but not as an instruction. It is read as: the diff adds no sentence, example, rule number or tool-schema wording to the planner's system prompt or `planTool.ts` aimed at F-2 or F-3; and no new entry in any prompt-side vocabulary list. A change to `catalog.ts` **labels** or to declared `semanticTerms` / `semanticTermCues` is not a prompt rule and is permitted, because those are data the deterministic check reads. SA will walk the diff of `Planner.ts` prompt construction, `planTool.ts` and `catalogPrompt.ts` against that reading.

### Blocking findings

| # | Finding | Lands in |
|---|---|---|
| **SA-R-1** | **C-1 and S2-R2 name the wrong precedent.** "The existing grounding helper for write values" is `isGroundedIn` (`lib/business-os/bizql/mutate/MutateExecutor.ts:2834`), and `validatePlan.ts:1858` already records, in a comment, that it is **the wrong candidate for exactly this class**: it is a substring test, so `paid` is "grounded in" *unpaid invoices* — the precise false positive the enum check exists to catch — and its echo guard calls a one-word utterance that IS the label ungrounded. The precedent to copy is **`saidIt` (`validatePlan.ts:1893`)**: token-prefix matching with one leading Hebrew particle dropped, already used by both message-grounded filter checks. Amend C-1 and S2-R2 to name `saidIt`, keeping the reference to `isGroundedIn` only as the *shape* of the idea. Leaving this uncorrected invites Dev to reuse a helper the code says not to reuse. | `validatePlan.ts` — reuse `saidIt`, do not add a second matcher |
| **SA-R-2** | **The ask channel is gated twice, and the requirement describes neither gate.** `Planner.ts:896` only reaches `askInstead` when `problems.every(isSoftProblem)` is true, and only after two repair attempts (`attempt < 2` continues the loop at `:860`). Consequences Dev must build to: (a) every new F-2/F-3 problem class must be added to **both** `SOFT_PROBLEMS` *and* `ASK_INSTEAD_PROBLEMS`; (b) a class that is hard can never become a question; (c) **AC-9's "the soft-problem list no longer ships a dropped declared filter as an answer" must not be implemented by removing `'a grouping was asked for and dropped.'` from `SOFT_PROBLEMS`** — that makes it *fatal*, which kills the turn and gives the owner nothing, the exact outcome `validatePlan.ts:1667-1679` records as measured-and-rejected. Reword AC-9 to "returns a question instead of a shipped plan", and drop the second clause about the list. | `validatePlan.ts` (`SOFT_PROBLEMS`, `ASK_INSTEAD_PROBLEMS`), `Planner.ts:896-932` |
| **SA-R-3** | **F-2 as written has a hole the repair loop drives straight through.** `validateSemanticTermNotBypassed` (`validatePlan.ts:1995`) inspects only **literal** enum values (`:2036` — `if (!field.enumValues?.includes(literal)) continue;`). Its own repair message says "Use the term, or filter by a value the user actually named", so a model told that for *"show me invoices that are archived"* can answer with `{"$semantic":"unpaid"}` — which no check inspects — and ship "you have 3 unpaid invoices" under the owner's word. That is the same failure in a new coat, and it would pass this requirement as written. F-2 must be stated to cover **both forms**: if a predicate constrains field F — by literal **or** by `{"$semantic":…}` — and none of F's `enumValues`, its `enumLabels` in the owner's language, its `semanticTerms` keys or its `semanticTermCues` is `saidIt` in the owner's message, then nothing in the sentence grounds that filter at all, and the chat asks. This is the generic, catalog-driven rule: no word list beyond what the catalog declares (Platform Design Principles). AC-7's "or any answer that presents a different status under the owner's word" already covers it as a criterion; add the `$semantic` form explicitly to the F-2 row and to AC-8's F-2 test. | `validatePlan.ts` — the new check, beside `validateSemanticTermNotBypassed` |
| **SA-R-4** | **The question cannot be built where the problem is found, and the requirement does not say where it is built.** `validatePlan(plan, userMessage?)` (`:2859`) is synchronous, pure, has **no `language` parameter and no DB access**, and `:1661` records a deliberate contract: "one contract — a list of strings — and four callers". The sentence needs the owner's language and `enumLabels`, which live in the render layer (`describeFilters` / `describePlan` already take `{ language, enumLabels }`). **Parsing the problem string to recover the entity, field and values is forbidden** — it would make the comment corpus load-bearing for behaviour and break on any rewording. <br><br>**SA ruling under CLAUDE.md rule 7: one new pattern is approved for this cycle** — an additive, typed *ask descriptor* returned alongside the existing string list (e.g. `{ askClass, entity, field, offeredValues }`), with the existing `string[]` return unchanged so all four callers keep compiling. The sentence is rendered from that descriptor in the render layer, from catalog labels. This one object also serves three other requirements, which is why it is the right shape rather than three mechanisms: the stable key decision 8 needs (SA-R-13), the per-family field §11 Observability asks for, and the family tag the false-ask measurement needs (Q-B). No `any` anywhere in it (rule 6). | new descriptor type beside `validatePlan.ts`; renderer in `lib/business-os/bizql/render/` |
| **SA-R-5** | **"Offer the values that exist" cannot be honoured in Hebrew for every field, and AC-5 would fail on it.** `catalog.ts` declares 36 `enumValues` sets but only 21 `enumLabels` blocks: `subscriptions.status` (`active/completed/cancelled/past_due/paused`), the insight `status` and `severity` enums, and the four `currency` lists have **no labels at all**. Offering those to a Hebrew owner prints English storage tokens inside a Hebrew sentence, which Q-2 and AC-5 forbid. Of the 105 labelled values, 3 lack `he` and 3 lack `es`. Required rule: **a value may be offered only when it carries a label in the owner's language; a field whose offerable values are not fully labelled asks without enumerating.** Add it to S2-R3, and extend AC-2's parity test to cover it so a future enum cannot ship offerable-but-unlabelled. | `catalog.schema.ts` data as-is; guard in `lib/business-os/bizql/__tests__/` |
| **SA-R-6** | **S2-R4's "one of their own configured values" is undecidable where the check lives, and the blast radius is exactly one field.** `validatePlan.ts:1046-1051` states it plainly: `enumSource` values live in another table and vary per user, so validity "CANNOT be known without a database read"; the vocabulary is loaded asynchronously in `Planner.ts:451`. Checked against the catalog: **there is exactly one `enumSource` in the whole catalog** (`crm_pipeline_stages`, `scopedToUser: true`). So this is a scoping decision, not a design problem, and it must be made in the workplan rather than discovered: either thread the already-loaded labels into the check as an optional third argument, or scope the F-2 check to fixed `enumValues` this cycle and name the pipeline-stage field as deferred. Either is acceptable to SA; silence is not. | `validatePlan.ts` signature, or an explicit scope note |

### Blocking findings, continued — the surface

| # | Finding | Lands in |
|---|---|---|
| **SA-R-7** | **AC-11 and Q-4 need chips on a clarification, and that path does not exist today.** `ChatCommandPanel.tsx:982-983` renders `result.clarification` as a plain AI text message. Chips exist only for `msg.alternatives` (`:1650`) and `msg.choice.options` (`:1666`), both of which are other flows. So the panel **is** in this cycle's diff, and S1-R7's "renders through the existing chat message and chip path" overstates what is there. Reword S1-R7 to: an additive optional field on the clarification response, rendered with the **existing** chip component. That remains additive and C-4 still holds — no existing contract changes, no new surface — but QA must know the panel changed and must re-check the plain-text clarification path too. | `app/api/business-os/chat-v4/route.ts:1618-1623`, `components/business-os/ChatCommandPanel.tsx` |

### Decisions on the open questions

Recorded here with the reason. Q-A, Q-B and Q-C are now closed; Dev plans against these.

**Q-A — "few enough to offer" is 5, and the constant already exists in spirit.**
Not a taste call: the existing chip path's reply parser has a **closed** ordinal vocabulary of exactly five positions (`PendingChoiceStore.ts:280-286`, first…fifth in three languages), and its comment says so explicitly — "`MAX_CANDIDATES` is 5, so this vocabulary is closed rather than a sample". `MAX_CANDIDATES = 5` lives in `lib/business-os/bizql/mutate/resolveTarget.ts:46`. A sixth chip would be unpickable by ordinal. So: **5**, declared as one named constant for all families, placed next to the ask descriptor (not in `resolveTarget.ts`, which is about rows), with a guard test pinning it equal to `MAX_CANDIDATES` and a comment naming the ordinal list as the reason. Consequences to accept: `invoices.status` has 7 values, so the flagship *archived* case asks **without** listing — that satisfies AC-7, which requires a question and not a list; `proposals.status` has 9, several labelled as whole sentences ("agreed, then stopped part-way"), so excluding it is a mercy. Both sides of the threshold are therefore testable against real catalog fields (AC-11), with `bookings.status` at 4 on the offering side.

**Q-B — take the BA's method, with the instrumentation named and three exclusions written down now.**
It is the cheapest honest definition and it reuses the harness's own `assertPlan`, so no new judgement is introduced. Definition, fixed **before** the measurement:

> A **false ask** is an ask raised during the cold run (`--no-cache --runs=3`) whose *suppressed plan* — the plan that existed at the moment the check fired — passes the scenario's own `expect` block under the harness's existing `assertPlan`. An ask whose suppressed plan fails `assertPlan` is a **true ask**. Reported as counts per family per run, plus the union across the three runs; never as a single blended percentage, because the noise band is ±3 scenarios.

Implementation that makes it computable, and it is small: the clarification return carries the suppressed plan's steps, the route puts them in the **dev-only** `debug` payload beside the existing `debug.plan`, and `run-eval.ts` compares them. The harness already forces `NODE_ENV=development` for exactly this reason (`run-eval.ts:819`) and already notes at `:751-755` that a clarification response carries no plan. C-2 is satisfied: no network, no model call, and `tests/business-os-chat/` is the sanctioned exempt harness (brief §8.8). Three exclusions, stated now so the number is not argued about later:

1. The **6 scenarios that already expect a clarification** (`clarification` / `clarificationOrFailure`, `filter-on-impossible-status` among them) are expected asks. Out of the numerator, reported separately.
2. Scenarios with no plan expectation — writes asserted on outcome, and `expect: none` — are **unjudgeable**, counted and reported as such rather than silently treated as true asks.
3. The suppressed plan must **never** reach a production client. `debug` is already `NODE_ENV === 'development'` gated; keep it that way. This metric is eval-only by construction, and the requirement should say so.

**Q-C — exactly one entry changes behaviour. Ruled per entry; "all of them" is rejected.**
`SOFT_PROBLEMS` (`validatePlan.ts:1664-1682`) has four entries, not a long list:

| Entry | Ruling | Why |
|---|---|---|
| `answer.text is required.` | **stays soft, does not become a question** | About the answer *sentence*, not about a guess in the data. Making it hard was measured: coverage 69%→81% but `valid` 293/297→262, and 31 turns became "I didn't quite follow that" where they had shown a count. There is nothing to ask the owner. |
| `answer.text cites no step.` | **stays soft**, keeps its existing degradation | `Planner.ts:934-940` already drops the false sentence and lets the renderer answer from what was read. Again nothing to ask. |
| `a declared grouping was bypassed.` | **already asks** — unchanged mechanism, new sentence | This is F-2's channel today and the only member of `ASK_INSTEAD_PROBLEMS`. Slice 1 gives it a sentence; SA-R-3 widens what reaches it. |
| `a grouping was asked for and dropped.` | **becomes an ask** (added to `ASK_INSTEAD_PROBLEMS`, **kept** in `SOFT_PROBLEMS` per SA-R-2) | F-3, the "nobody owes you anything" failure (`validateAskedGroupingNotDropped`, `:1953`). This is the single behaviour change under D-6. |

So for QA: **one** previously-shipping behaviour changes, plus whatever SA-R-3's widened F-2 newly catches. Any new F-2 class is a new entry in both lists and must be listed individually in the workplan with its own test.

**Q-D — now decided by the user (brief §3 decision 8: ask again without a cap, never the same question twice). Two rulings it needs from this review.**

**SA-R-13 (blocking) — where "already asked this turn-chain" is tracked.** Reuse `ConversationContext` in `lib/business-os/bizql/memory/ConversationMemory.ts`, as an additive field holding the **ask-class keys** already asked (from SA-R-4's descriptor), never the rendered sentence — AC-3 forbids the raw string and a reworded question must not read as a new one. Four things Dev must build to, each of which bites otherwise:

1. **`save()` is a whitelist.** `ConversationMemory.ts:186-213` rebuilds a `trimmed` object field by field; a new field not added there is silently dropped on every save and the cap never fires. This has to be in the workplan's step list.
2. **The precedent to copy is `preferences`** (`:115-122`) — "Choices the user has made, so the same question is asked once", keyed `entity.field`. Same intent, same shape. Use it as the model; do not invent a store.
3. **The turn-chain boundary already exists**: `STALE_AFTER_MINUTES = 30` (`:45`) expires the whole context, so "this turn-chain" needs no new definition and no new expiry.
4. **`pendingQuestion` stays the owner-facing sentence**, because `renderContextForPrompt` (`:246-255`) feeds it to the model as "You asked the user: …". That is S1-R5 and it is correct. The class key is a *second*, parallel field — the sentence is for the model and the owner, the key is for the cap. Note the onboarding flow already stores stable keys rather than sentences (`OnboardingConversationManager.ts`: `'name_confirm'`, `'story_again'`), so this is an in-repo pattern, not a new one.

Also: the existing write-side choice flow has its **own** two-attempt give-up (`PendingChoiceStore.shouldGiveUp`, `MAX_ATTEMPTS = 2`). Decision 8's "no cap" is about clarifications and **must not** be implemented by touching that — C-4 forbids it and it is a different flow. Add an acceptance criterion: *the same ask class is never asked twice in one turn-chain; when the only remaining ask is one already asked, the chat stops and names the page.*

**SA-R-14 (advisory) — prose is acceptable for "names the page" in this cycle. Not blocking.**
I considered raising it as blocking and rejected that, for a measurable reason: a dead end in words is strictly better than what we are removing. Today the owner gets a confident wrong answer about money, acts on it, and has no signal to check. A sentence naming the page is actionable with one more action by the owner; "nobody owes you anything" is actionable with none. So prose ships. Two conditions: the sentence must name the page in the owner's language and obey Q-1 to Q-7 like any other clarification (no route path, no URL fragment, no component name — "open the Invoices page" and not `/business-os/invoices`), and it must be built so slice 3 replaces the sentence with a `DialogAction` link **without** rewriting the decision that produced it. D-5 already says this cycle must not block slice 3; this is the concrete form of that.

### Advisory findings

| # | Finding |
|---|---|
| **SA-R-8** | **Measure the ask path's latency separately, and do not short-circuit the repair loop this cycle.** An ask currently costs two repair model calls before the question is asked (`Planner.ts:860-877` then `:907`), and C-3 makes latency the ceiling. I considered requiring a short-circuit and rejected it for this cycle: for F-3 the repair message names the exact filter to add and often fixes the turn correctly, so skipping it would trade latency for wrong answers — the wrong direction. Instead, AC-16 should report `latency_ms` **for turns that ended in an ask** separately from turns that ended in an answer. That makes a short-circuit a decision for the gate, on data, rather than a guess now. If the figure is bad, the lever is ordering the ask-class check before the repair branch, which is a small change. |
| **SA-R-9** | **Stale counts in the requirement.** `tests/business-os-chat/scenarios.json` holds **90** scenarios, not 81 (brief §5/§8 and AC-17 say 81; the brief predates nine additions). 6 of them already expect a clarification. AC-17 should cite the run's own reported count rather than a literal, or it will fail on arithmetic rather than on behaviour. |
| **SA-R-10** | **Run one scenario before writing the F-2 check.** The `filter-on-impossible-status` note records the failure with `repairAttempted false`, measured 2026-09-26 — i.e. the plan validated clean on the first attempt, which suggests `validateSemanticTermNotBypassed` (which *should* fire on `status eq "cancelled"` for that sentence, since `invoices.status` declares `semanticTerms`) **did not yet exist** at measurement time. If it fires today, the archived case is already reaching `ASK_INSTEAD_PROBLEMS` and AC-7 is a **slice-1 sentence problem**, not a new check — which would make this cycle materially smaller. Cheap to establish: `npm run eval:chat -- --no-cache --filter=impossible`. Do it before building, and record the answer in the workplan. |
| **SA-R-11** | **Checked and not a risk: `defaultScope`.** It injects predicates (`proposals`, current-versions-only) in the **compiler** (`compiler.ts:1470`), after validation, so a system-added filter can never be mistaken for a model guess by the new check. Also checked: `normalizePlan`'s `unwrapEnumValuesDressedAsTerms` (`validatePlan.ts:225`) runs before validation, so the check sees unwrapped literals. Correct order already. Dev need not re-derive either. |
| **SA-R-12** | **Risks brief §7 does not name — both are false-ask generators, and both are specific.** <br><br>**(a) The grounding word was said in an *earlier* turn.** The check's only haystack is `request.message`. For "and the cancelled ones?" after a list of invoices, or any pronoun follow-up, the value is grounded in the *conversation*, not in this sentence — so a correct plan gets questioned, and the owner is asked about a word they just used. This is the most likely source of a high false-ask number, and it is avoidable: `request.context` is available at both call sites (`Planner.ts:312` and `:811`) and carries `pendingQuestion` and `turns`. The workplan must state what the haystack is. SA's view: the owner's current message **plus** the pending question **plus** the previous turn's utterance, nothing older. <br><br>**(b) Hebrew morphology, in the permissive direction.** `saidIt` strips exactly **one** leading particle from `[להבוש]`; two glued particles, or a definite article inside a construct, will miss and produce a false ask. `catalogPrompt.ts:510`'s `mentions()` is the other in-repo precedent and takes the opposite approach — plain substring for any non-Latin needle, with the comment explaining that `\b` is meaningless in Hebrew. **Rule: for a non-Latin needle, fail permissive.** A missed catch costs one wrong answer we already live with; a false ask in Hebrew costs the owner's trust in the feature on the turn they first meet it. Do not invent morphology beyond what these two helpers already do (Platform Design Principles: no hand-written word tables). |
| **SA-R-15** | **CLAUDE.md compliance of what the requirement implies — checked file by file.** Rule 3: every file in the likely diff is already Pino-clean (`validatePlan.ts`, `Planner.ts`, `describePlan.ts`, `catalogPrompt.ts`, `ConversationMemory.ts`, `route.ts`, `ChatCommandPanel.tsx` — **zero** `console.*` between them), so no conversion debt and nothing to flag to the user. Rule 6: the ask descriptor and the offered-values array must be fully typed; `route.ts` carries one pre-existing `: any` which is not in scope to fix here. Rule 1: the one per-user vocabulary read already goes through `loadUserEnumLabels` with `scopedToUser` honoured — and since `crm_pipeline_stages` is the catalog's **only** `enumSource` and it is `scopedToUser: true`, §11's "a question must never reveal a value from another business" is structurally satisfied; no new data access is needed and none should be added. Rule 7: the only new pattern approved is SA-R-4's ask descriptor. Rule 5 and the provider factory are untouched — this cycle removes model calls, it does not add any. Platform Design Principles: satisfied, provided SA-R-3's check is expressed over declared catalog data and SA-R-5's offering rule reads `enumLabels`; any hand-written list of statuses or entity names in the sentence builder is an automatic code-review rejection. |

### Acceptance criteria — achievable as written?

Each AC, with the file and function it lands in. "As written" means no amendment needed.

| AC | Verdict | Lands in |
|---|---|---|
| AC-1 | Achievable. Note the guard must enumerate ask **classes**, which only exists once SA-R-4's descriptor does. | guard in `lib/business-os/bizql/__tests__/`; renderer in `lib/business-os/bizql/render/` |
| AC-2 | Achievable, **extend** per SA-R-5 to cover offerable-but-unlabelled enum values. | same guard file; reads `catalog.ts` |
| AC-3 | Achievable. The "appears nowhere in the next request's prompt" half is testable directly against `renderContextForPrompt`. | `route.ts:1618-1623`, `ConversationMemory.renderContextForPrompt` |
| AC-4 | Achievable, and already true: `Planner.ts:910-913` logs the problem; keep the string in `debug`. | `Planner.ts`, `route.ts` `debug` block |
| AC-5 | **Not achievable as written** → fixed by SA-R-5. Today it would fail on `subscriptions.status` and the insight enums, which have no Hebrew labels at all. With SA-R-5's offering rule it is achievable. | `describePlan`-neighbour renderer |
| AC-6 | Achievable. Manual, QA-read, which is right for sentence quality. | QA report |
| AC-7 | Achievable; the scenario already encodes it (`expect: { clarificationOrFailure: true }`). See SA-R-10 — it may already pass. | `tests/business-os-chat/scenarios.json` |
| AC-8 | Achievable. F-2's test must include the `$semantic` form (SA-R-3). F-1 and F-4 are existing checks needing only a sentence. | `validatePlan` unit tests |
| AC-9 | **Not achievable as written** → second clause is actively dangerous, see SA-R-2. Reword and it is achievable. | `ASK_INSTEAD_PROBLEMS` |
| AC-10 | Achievable, and the both-directions requirement is the right shape — it is what stops the check passing by asking about everything. The "own configured values" half depends on SA-R-6's scoping decision. | `validatePlan` unit tests |
| AC-11 | Achievable **only with** SA-R-7 (the panel has no chip path for clarifications) and SA-R-5. Both sides of the threshold are testable with real fields: `bookings.status` (4) offers, `invoices.status` (7) does not. | `route.ts`, `ChatCommandPanel.tsx`, renderer |
| AC-12 | Achievable with existing machinery: the reply arrives with `pendingQuestion` in context and `renderContextForPrompt:246-255` already instructs the model to combine the two. Costs one planner call, which C-3 accepts. | `ConversationMemory`, `Planner` |
| AC-13 | Achievable and cheap — `validatePlan` is pure and synchronous, so the F-2/F-3 checks are unit-testable with no provider at all. The strongest criterion in the set. | `validatePlan` unit tests |
| AC-14 | Achievable; see the reading recorded above the findings table. | SA code review |
| AC-15 | Achievable with Q-B's definition and its instrumentation; eval-only by construction. | `run-eval.ts`, dev-only `debug` |
| AC-16 | Achievable. **Add** the ask-turn latency split per SA-R-8. | `token_usage` queries, QA report |
| AC-17 | Achievable; cite the run's own scenario count, not 81 (SA-R-9). | QA report |
| AC-18 | Achievable, and it is a *don't* — nothing to build. | `scenarios.json` unchanged |
| AC-19 | Achievable, with SA-R-7's clarification: adding an optional response field and a chip render is additive; replacing a contract is not. | whole diff |
| AC-20 | Achievable. SA will diff comments explicitly. C-5 and the brief §7 "second risk" both depend on it. | whole diff |

**New criteria to add:** AC-21, no ask class is asked twice in one turn-chain, and when the only remaining ask was already asked the chat stops and names the page (decision 8, SA-R-13). AC-22, the suppressed plan used for the false-ask measurement never appears in a non-development response (Q-B exclusion 3).

### Conditions for approval

Revise the requirement on SA-R-1 through SA-R-7 and SA-R-13, add AC-21 and AC-22, correct AC-5, AC-9 and AC-17, and record the Q-A / Q-B / Q-C decisions above in sections 10, 12 and 8 respectively. No second SA requirement-review round is needed: Dev may fold these into the workplan directly, and SA will check them there. **The workplan must state, in its own words, where the sentence is built, what the grounding haystack is, and which problem classes move — those three are where this cycle will go wrong if it goes wrong.**

### Approval

- [x] Requirement reviewed
- [ ] Requirement approved as written
- [x] Approved subject to the conditions above — Dev may start the workplan now, folding SA-R-1…SA-R-7 and SA-R-13 into it

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | Created | BA. Slices 1 and 2 of the shared chat brief: the clarification becomes a real owner-facing question, and the chat asks when it guessed a value. Status Draft, pending SA requirement review. |
| 2026-12-09 | SA requirement review | SA. Added § SA Requirement Review: 8 blocking findings (SA-R-1…7, SA-R-13), 6 advisory. Confirmed C-1/AC-14 carry the deterministic constraint, corrected the named precedent from `isGroundedIn` to `saidIt`, approved one new pattern (the ask descriptor) under rule 7. Closed Q-A (5, pinned to the existing closed ordinal vocabulary), Q-B (suppressed plan vs the scenario's own `expect` via `assertPlan`, three exclusions) and Q-C (one entry changes: `a grouping was asked for and dropped.`). Ruled prose-only handoff acceptable for decision 8 this cycle. |
