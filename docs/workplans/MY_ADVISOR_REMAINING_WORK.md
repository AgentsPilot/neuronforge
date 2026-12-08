# My Advisor — what is left to finish

> **Last Updated**: 2026-12-07
>
> **Next:** the learning loop is [Learning Loop Phase A](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md) ([workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md)).

## Overview

The plan *"My Advisor — learn the business, then advise it"* set a four-step
order: **learn → teach → recommend → act later**. Steps 0 through 3 are built.
This document records what is NOT built, so the plan survives the session it was
written in.

It exists because the plan lived in a session-scoped file. Everything here was
measured against live code or the live database on 2026-12-05; where a figure is
quoted, the file and line that produced it is named, so the next person can
re-measure rather than trust this page.

**The one thing to read first:** item [F1](#f1-the-denominator) corrects a
premise the original plan was built on. The plan said the field it needed was
already there. It is not, and that changes the size of the job from copy editing
to a pipeline change.

---

## Table of Contents

- [Where the plan stands](#where-the-plan-stands)
- [F. Feature work not built](#f-feature-work-not-built)
- [V. Verification never run](#v-verification-never-run)
- [V5, answered](#v5-answered)
- [V1, answered](#v1-answered)
- [D. Decisions that are the owner's, not ours](#d-decisions-that-are-the-owners-not-ours)
- [N. Deliberately not doing, with the reason](#n-deliberately-not-doing-with-the-reason)
- [Change History](#change-history)

---

## Where the plan stands

| Step | State | Where it lives |
|---|---|---|
| **0. Make the numbers agree** | ✅ Done | `lib/payments/overdueReceivables.ts` declares "an overdue receivable" once; the detector, the metrics snapshot and the outcome loop all read it |
| **1. LEARN** | ✅ Done | `lib/business-os/insight/learn/` — five parts, each with its own read; threaded as the `learned` face of `BusinessState` |
| **2. TEACH** | ✅ Done | `lib/business-os/insight/teach/teachingFacts.ts` plus the `learnedLines` block in `InsightAdvisorCard.tsx`, in three languages |
| **3. RECOMMEND** | ✅ Done | `lib/business-os/insight/prioritizer/whatSheCaresAbout.ts` — a lift-only multiplier on what she has acted on before |
| **4. ACT** | ⬜ Out of scope | Deliberately excluded by the plan. The rungs exist (`AUTONOMY_IN_FORCE`, `ACTION_CEILINGS`, `mayActUnprompted`) |

---

## F. Feature work not built

### F1. The denominator

🟢 **Shipped for the flagship card, 2026-12-06.** The pipeline, the copy and the
guards are in; what remains is per-detector classification, below.

**What the owner reads now**, on the card she sees most:

> That is 2 of the 6 invoices you are waiting on.
> Every one of the 5 invoices you are waiting on is overdue.

The second is not an edge case: live on 2026-12-06, **two of four accounts had
every unpaid invoice overdue**, so the whole-share wording is the common one. It
exists because "5 of the 5" reads like a bug, the same way "paid 0 days after
you raise them" did before the same-day wording was written for it.

**How it travels.** `BaseDetector.createDetectionResult` no longer throws
`sampleSize` away: it puts the figure and its unit on
`process_parameters.sample_size` / `.sample_unit`, beside `learned` and
`handled_by`. **No migration** — `insights` has no `sample_size` column and
needs none, because the figure feeds one sentence and nothing aggregates it.

**The unit names the POPULATION** (`unpaid_invoice`), not the entity. The share
is only true of the set it was counted over, and a generic noun would let the
same sentence quietly start meaning something else. A unit with no authored
sentence renders NOTHING: `t()` returns the key when a key is missing, so an
unknown unit would print `insight.denominator.unpaid_invoice` at an owner.

**The denominator reuses step 0's declaration.** `UNPAID_INVOICE_STATUSES` from
`lib/payments/overdueReceivables.ts`, so numerator and denominator are selected
by one list and cannot drift. Deliberately NOT a far-future `asOfDate` on the
existing read: that is exactly how `MetricsComputeService` came to disagree with
this detector, and step 0 existed to remove it.

#### What is left: 36 classification decisions, not a sweep

`sampleSizeDeclared.guard.test.ts` already holds the list and argues the case
better than this doc can: *"The fix is not 'add `sampleSize` to 42 files'. It is
42 CLASSIFICATION decisions"*, because `effectiveClaimType` defaults an
undeclared detector to `rate` and many are not rates at all. The dangerous
direction is explicit: declaring `instance` makes a detector LOUDER, since an
instance claim may run on a `learn` vector, which is the day-52 class of bug.

So the list may only shrink, one file at a time, each removal a decision with a
test run behind it. **Only 4 of 51 detectors declare a sample size today.** Any
detector that starts declaring one now gets the sentence for free.

---

### F1 (historical). Why the plan called this hard

🔴 **Bigger than the plan thought, and the reason is worth keeping.**

The plan wanted every card to carry the denominator she already owns:

> 16 of your 60 invoices are overdue. Together that is ₪4,871.70.

and asserted the groundwork was done: *"`sampleSize` is already on
`DetectionResult` and `sampleSizeDeclared.guard.test.ts` already forces
non-instance claims to declare it."*

**The first half of that is false.** `BaseDetector.createDetectionResult`
destructures the field out and returns the rest:

**File:** `lib/business-os/insight/detectors/catalog/BaseDetector.ts`

```typescript
const { sampleSize, ...rest } = params;
// ...used only to compare against this.definition.minSamples, then dropped
return { detectorId: ..., ...rest, ...this.honest(rest) };
```

`sampleSize` is a **gate input that is thrown away**. It appears zero times in
`InsightRepository.ts`. No card can render a denominator today and none does.

So this is not copy work. It needs, in order:

1. `sampleSize` carried on `DetectionResult` rather than discarded
2. a column to persist it on `insights`, and the repository write that fills it
3. the read path exposing it to the template builders
4. the sentence patterns, in three languages

**Why it is still worth doing:** it is the plan's answer for every metric with no
history, which is most of them. `hasRealBaseline()` is false on the large
majority of live insights, and for those a denominator is the only honest way to
say where she stands.

### F2. The remaining duplication-map items

🟢 Easy. Items 4 through 8 of the duplication map were each judged deliberate or
free, and need no work. Recorded here only so the next reader does not re-survey
them: see the map in the archived plan and the Change History of
[BUSINESS_OS_INSIGHTS_MODULE.md](/docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md).

---

## V. Verification never run

These are checks, not code. None of them has been run, so nothing below should
be described as verified.

| # | Check | Why it matters | Needs |
|---|---|---|---|
| **V1** | ~~Did insights with a real baseline rise from 4 of 141?~~ **Measured 2026-12-06: 3 of 145. It did not rise, and it could not have.** See [V1, answered](#v1-answered) | — | Done |
| **V2** | ~~Open all ~10 cards and read each as teaching~~ **Done 2026-12-06 for the templated copy: 12 cards rendered across 2 accounts in both languages, which found the plural defect below. The LLM-written lines still want a cron run** | Twice this week, reading the live output caught a defect every test passed over: three cards with the identical sentence, and "paid 0 days after you raise them" on an overdue card | localhost |
| **V3** | ~~Hebrew render: no Latin prose, no untranslated key~~ **Done 2026-12-06: 0 leaks and 0 untranslated keys across every live detection, checked by script rather than by eye** | `INV-4`. The teaching copy is new in all three languages and has only been checked by template enumeration | localhost, Hebrew |
| **V4** | ~~`verifyCardText` warn log empty across a full detection run~~ **Advanced 2026-12-06: `insight-dry-run` reports "Nothing suspicious" across 9 accounts and 59 detections, after fixing the one thing it found.** The LLM-side warn log still wants a real cron run | Partly done |
| **V5** | ~~Same findings, different `pain_points` → different order~~ **Run live 2026-12-06: the lift applies and the figures are untouched, but the ORDER did not move and the reason matters.** See [V5, answered](#v5-answered) | — | Done |
| **V6** | ~~Scoped typecheck confirming the command exited~~ **Done 2026-12-06: full `tsc --noEmit` at 8 GB, exit code captured as 2 rather than a crash, 1,811 errors repo-wide, none on a line this work touched** | — | Done |

---

## D. Decisions that are the owner's, not ours

| # | Decision | What is true today |
|---|---|---|
| **D1** | The guessed `clients_per_week` shown in settings | Every non-null value on the platform is either `5` (the default) or `15` (guessed from the adjective "busy"). The column records no provenance, so nothing can tell a real answer from a default. `BusinessProfileSection` renders it to her in a `<p>`, **not editable**, so she cannot correct it either. Options: make it editable, hide it, or ask her once |
| **D2** | The `hypothesis` model and temperature | An operator setting. The policy file says the value should come from the reject pile, and the evidence now exists: 2 runs, the same tautology, rejected both times |
| **D3** | C0 money-honesty items M1, M2, M3, M6, M7, M8 | Un-audited. M5 is fixed and M4 is mitigated on the reports page, so the original C0 list is stale and needs re-auditing before any of it is acted on |

---

## N. Deliberately not doing, with the reason

Recorded so these are not re-opened as oversights.

| # | Not doing | Reason |
|---|---|---|
| **N1** | Filtering the briefing so it cannot narrate a Needs-You item (duplication map #2, which the plan called "the main one") | Measured: **all six** of the briefing's outlook gap reads are in that overlap, so the filter empties the outlook. Worse, `isQuiet` would flip to quiet on a day two people wrote in, silencing the morning email on exactly the days it exists for. The briefing reaches someone not looking at the dashboard; saying one true thing twice was never the defect, disagreeing about it was, and that is closed |
| **N2** | New detectors | Decision taken: depth over breadth |
| **N3** | Cohort or industry comparison | Rejected 2026-10-06. Her own past is the only yardstick, and the only one defensible on a platform holding no industry data |
| **N4** | Unifying the other overdue-invoice definitions (`snapshots.ts` `OWED`, `definitions.ts` `ISSUED`, `BriefingFactsService`, `CashArAgingDetector`, `stats/route.ts`) | They answer different questions. `stats/route.ts` counts unpaid invoices, not overdue ones; `ISSUED` is the set a chase may target. Step 0 unified the ones that shared a `metric_key` and therefore had to agree |
| **N5** | Filtering the outcome loop's gap reads to match the card | Would introduce the bug it was meant to fix. The baseline is `affected_count` for every insight acted on before `gapAtAction` existed, and that is the detector's unfiltered count. Filtering only the later reading compares 16 unfiltered invoices with 11 filtered ones and reports an improvement on a day nothing happened. The loop now refuses to measure what it cannot attribute instead: see `attributableToOwner` in `gapAsMeasure.ts` |

---

## V5, answered

Run live on `5f63adbd`, the only account on the platform with recorded concerns
(pain points `no_shows`, `payment_collection`, `manual_reminders`; goals
`save_time`, `grow_clients`). The same four findings ranked twice: once with her
concerns, once as if she had never been asked.

| Finding | With | Without | Lift | Category |
|---|---|---|---|---|
| `cash_ar_aging` | 86.25 | 75.00 | ×1.150 | cash_flow |
| `cash_revenue_at_risk` | 69.00 | 60.00 | ×1.150 | cash_flow |
| `cash_ar_overdue` | 67.27 | 58.50 | ×1.150 | cash_flow |
| `sys_automation_unadopted` | 60.56 | 48.45 | ×1.250 | operations |

**The lift is real and correctly calibrated.** `cash_flow` takes ×1.15 from
`payment_collection`; `operations` takes ×1.25 because it matches both a pain
point (`manual_reminders`) and a goal (`save_time`), which is what
`CONCERN_LIFT_BOTH` exists for.

**The figures are untouched**, which is the half of V5 that mattered most: the
multiplier changes rank and never a number.

### ⚠️ But the order did not move, and that is a property of the design

Three of the four findings are `cash_flow`, so they receive the SAME
multiplier, and a uniform multiplier cannot reorder items that share it. The
only cross-category pair sits 6.7 points apart, while the differential between
×1.15 and ×1.25 near a score of 60 is worth about 6. It came one point short.

So **a concern lift can only reorder findings of DIFFERENT categories that are
already close.** On an account whose findings are dominated by one category, and
`cash_*` dominates nearly every account here, it does nothing at all.

That follows from keying on category rather than detector id, which
`whatSheCaresAbout.ts` chose deliberately so that 50 detectors do not become 50
map entries that go stale silently. Recorded rather than changed: a finer key
would reorder more and rot faster.

**What it means for the plan:** step 3 works, and it is close to inert on real
data. If ordering by what she cares about is meant to be visible to her, the
levers are the size of the lift and the granularity of the key, and both are
product decisions rather than bugs.

---

## V1, answered

Measured against live data on 2026-12-06, after the advisor work merged.

| | |
|---|---|
| Insights in the last 60 days | **145** across 7 accounts |
| With a real baseline (`hasRealBaseline`) | **3** |
| Carrying the `learned` teaching facts | **0** |

### The verification's premise was wrong, the same way F1's was

V1 asked whether steps 1 to 3 would raise `hasRealBaseline`. They cannot.
`hasRealBaseline` reads the DETECTION's own `percentChange` and `baselineValue`;
the learned face is a separate payload on `process_parameters`, and nothing in
it writes either field. The count was never going to move.

That exposes two readings of step 1 that the plan did not separate:

1. **Give the detectors real baselines** by wiring `BaselineCalculator` to the
   `derived_metrics` series that exist, so a detection carries a `baselineValue`
   and a card may honestly say "up from". **Not built.**
2. **Hold a learned record** of how the business runs, for the teaching copy.
   **Built.**

The plan's Files table names only the second, and its verification measures only
the first. Both are worth having and they are different jobs.

### Why this makes F1 the next thing, not an alternative to it

**142 of 145 live insights have no baseline at all** — zero on every one of the
four accounts measured today. So for almost every card the honest options are
the denominator (F1) or silence. That is exactly F1's argument, now with a
figure behind it.

### Why `learned` is 0, which is not a defect

The last detection run was **2026-12-06 03:00 UTC**; the deploy landed at
**03:44:51 UTC**. No run has executed the new code. The next scheduled run is
the first that can carry teaching facts, so V2 and V4 cannot be judged before
then.

### ⚠️ `buildBusinessState` WRITES, and the detect cron calls it

Found while trying to verify this without waiting for the cron.
`buildBusinessState` reads its automation face through `installedAutomations`,
which calls `ensureEssentialAutomations` **before** its read — deliberately, so
an owner's first view of the list already contains the essential agents. That
installs any essential automation the business can use and lacks.

So the state assembler installs agents, and `app/api/cron/insight-detect` runs
it for every business, as does every dashboard render.

It is defensible behaviour: idempotent, it respects a pause, and
`automationApplies` refuses a business that cannot use the automation. What was
not defensible was `scripts/insight-state-check.ts` claiming "READ-ONLY. It
writes nothing". Running it against `.env.local`, which is the LIVE database,
installed `assess_refund_requests` ("Refund requests") on account `5f63adbd` at
04:01:22Z. The account had never had it and nothing was undone; it was due on
that owner's next dashboard load. The header is corrected and the script now
says so at runtime.

~~**Open for a decision:** whether a function named `buildBusinessState` should be
able to install an agent, or whether the write belongs behind an explicit
opt-in so read-only callers can assemble state without changing it.~~

✅ **Done.** `buildBusinessState` now calls
`installedAutomations(userId, { ensureEssentials: false })`
(`lib/business-os/insight/state/buildBusinessState.ts`, the `installedAutomations`
read in its `settle` list, ~line 242), so assembling state installs nothing. The
agents list and the refund flow still install the essential agents. Marked done
for [Learning Loop Phase A](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_A_REQUIREMENT.md)
(A0-R19), whose [workplan](/docs/workplans/BUSINESS_OS_LEARNING_LOOP_PHASE_A_WORKPLAN.md)
carries the learning-loop work that follows on from this plan.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-07 | `ensureEssentials: false` marked done; link to Learning Loop Phase A | A0-R19 (Phase A slice 2). The open decision under "`buildBusinessState` WRITES" was taken in code: the state assembler reads the agents with `ensureEssentials: false` (`buildBusinessState.ts` ~:242) and installs nothing. Added a pointer to the Phase A requirement and workplan, where the learning loop continues |
| 2026-12-06 | She can be asked what she wants help with, and the DDL is applied | V5's answer was that the lever is the INPUT, not the multiplier: `pain_points` and `goals` are extraction output, one of nine accounts carries any, and nobody had ever asked her. So `user_preferences.help_priorities` and `help_priorities_confirmed_at` were added and **APPLIED to the live project on 2026-12-06** — verified 0 of 2 columns before and 2 of 2 after, 23 to 25 columns, 14 rows unchanged, both nullable with NO default so every existing row still reads NULL for "never asked" rather than `{}` for "chose none". The real risk was never the DDL but PostgREST refusing a whole select for an unknown column, so the app's own client selected both columns afterwards: no error, both null, the reader live rather than degrading. `STATED_LIFT = 1.35` sits above the 1.25 for two inferred lists because being asked is a bigger difference than being guessed about twice, and her answer does not stack on the guess. Still lift-only and still under half a severity band. Rollback is in the migration header. **The question itself is not built**: a control she can answer that then fails to write is worse than none, and it is the next slice now the column exists |
| 2026-12-06 | The plural debt is cleared: 0 of 50 detectors say "1 things" | The 22 pinned in the morning are done, so all 34 that were wrong now read correctly at one in both languages and the guard's ceiling is 0 rather than "may only shrink". Two passes on purpose: the first took the 12 that fire at one on real data because those were reaching owners that day, the second cleared the rest once the shape was proven. Keeping the list in between is what made the second pass safe — every entry was asserted to be STILL wrong, so a fix could not land without delisting it, which is also how the second pass found its own errors. Six cases survived the first sweep and only the guard caught them, including three ENGLISH descriptions ("1 parts of your business", "approximately 1 hours", "Across 1 clients") that the earlier regex pass had missed because the English titles were fixed and the descriptions were not. One self-inflicted break too: a ternary whose false branch swallowed the sentence's shared tail and left the template unclosed |
| 2026-12-06 | V5 and V6 answered; the concern lift is real and nearly inert | V5 run live on the only account with recorded concerns. The lift applies exactly as designed (`cash_flow` ×1.15 from `payment_collection`, `operations` ×1.25 for matching both a pain point and a goal) and the figures are untouched, which is the half that mattered. But the ORDER did not move: three of four findings share `cash_flow`, and a uniform multiplier cannot reorder items that share it. The one cross-category pair sat 6.7 points apart against a differential worth about 6, so it came a point short. A concern lift can therefore only reorder findings of DIFFERENT categories already close together, and on an account dominated by one category it does nothing — a consequence of keying on category rather than detector id, chosen deliberately so 50 detectors do not become 50 entries that rot. Recorded rather than changed. V6 done: full `tsc` at 8 GB with the exit code captured as 2 rather than a crash, which is the distinction the ship drill asks for because an OOM prints a V8 trace and no diagnostics; 1,811 errors repo-wide, none on a line this work touched |
| 2026-12-06 | Every card that found one thing said "1 things" (V2, V3) | Rendering all 12 live cards in English and Hebrew found that **11 of 11 detectors firing with a count of one showed broken grammar**: "1 חשבוניות שלא שולמו", "יש 1 אנשים לפנות אליהם", "1 Agents Have Stopped Working". Hebrew is the worse half structurally: the English copy mostly carries a `plural ? 's' : ''` ternary while the Hebrew interpolates a count straight into a plural noun, and Hebrew does not form a plural by suffix, so the singular is a different phrase and sometimes a different verb. The module already knew the rule — `LanguageContext`'s interval copy says "'1 ימים' is as wrong as '1 days'" — and the cards did not follow it. 28 strings fixed across 12 detectors: everything that fires at one on live data, plus `cash_ar_overdue`, the most-fired card of all, which happened not to hit one that day. Also fixed by reading rather than by regex: "לקוח אחד דחה את הפגישה **שלהם**", a singular subject with a plural possessive. The remaining 22 are pinned in `oneOfSomethingReadsLikeOne.guard.test.ts`, which asserts each is STILL wrong so a fix cannot be made without delisting, and which a new detector fails until its copy reads correctly at one. V3 came free and clean: 0 Latin-in-Hebrew leaks and 0 untranslated keys across every live detection, checked by script |
| 2026-12-06 | A chase button that queued nothing, found by the dry run | `insight-dry-run` flagged `cash_revenue_at_risk` offering `chase_overdue_invoices` while reporting `contact`. Not a false positive: `InsightActionEnqueuer` routes on `affectedEntityType`, and `chase_overdue_invoices` accepts only `invoice`, so every press returned `skipped` with nothing queued and one `warn` line as the only trace. The cause is one field doing two jobs — `affectedEntityType` labels the COUNT (three PEOPLE owing across sixteen invoices, and "3 invoices" there was itself a fixed defect) while the enqueuer used it to route and to pick the column the ids are written into. `actionEntityType` now states what `affectedEntityIds` ARE, defaulting to `affectedEntityType` for every detector whose count and ids are one kind. The harness was one step behind the dispatcher it exists to mirror and now resolves the type the same way, because a warning that is always present is a warning nobody reads. Dry run across 9 accounts: 59 detections, nothing threw, "Nothing suspicious" |
| 2026-12-06 | F1 shipped for the flagship card | `sampleSize` stopped being discarded by `createDetectionResult` and now travels on `process_parameters` with a unit naming its POPULATION, so no migration was needed. `cash_ar_overdue` declares its denominator from `UNPAID_INVOICE_STATUSES`, the same list step 0 declared, so the two cannot drift. Live on four accounts: 2 of 6, 4 of 5, and twice every-unpaid-invoice-overdue — which is why the whole-share case got its own wording, after reading the output showed "5 of the 5" and, before that, a partial line that was a fragment rather than a sentence. 33 tests: 5 on the detector, 16 on reachability including both variants in three dictionaries, and the card's refusal to print a key. What remains is the 36 classification decisions `sampleSizeDeclared.guard.test.ts` already catalogues and argues against sweeping |
| 2026-12-06 | V1 answered, and it answered something else | 3 of 145 insights carry a real baseline, so the count did not rise and could not: `hasRealBaseline` reads the detection's own fields and the learned face writes neither. That splits step 1 into two jobs the plan ran together — wiring real baselines (not built) and holding a learned record (built) — and puts a figure behind F1, since 142 of 145 cards have no baseline to compare against. `learned` is 0 because the last detection run preceded the deploy by 45 minutes. Also found: `buildBusinessState` installs essential agents through `installedAutomations`, so the state assembler writes and the detect cron writes with it; `scripts/insight-state-check.ts` claimed to be read-only, and a run of it installed a real agent on a live account |
| 2026-12-05 | Created | Recorded what the My Advisor plan has not finished, after steps 0 through 3 landed. F1 corrects the plan's premise that `sampleSize` already reached `DetectionResult`; N1 and N5 record two prescriptions measured and declined with their reasons |
