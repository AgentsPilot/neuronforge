# My Advisor — what is left to finish

> **Last Updated**: 2026-12-05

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

🔴 **Hard, and bigger than the plan thought.**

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
| **V1** | Did insights with a real baseline rise from **4 of 141**? | The plan's own headline number, and the measure of whether step 1 achieved anything. Never re-counted after the learning layer landed | A query against live `insights` |
| **V2** | Open all ~10 cards on the reporting account and read each as teaching | Twice this week, reading the live output caught a defect every test passed over: three cards with the identical sentence, and "paid 0 days after you raise them" on an overdue card | localhost |
| **V3** | Hebrew render with the LLM area disabled: no Latin-script prose, no untranslated key | `INV-4`. The teaching copy is new in all three languages and has only been checked by template enumeration | localhost, Hebrew |
| **V4** | `verifyCardText` warn log empty across a full detection run | The guard against a figure that is not the finding's own. Built, never read in anger | A full cron run |
| **V5** | Two profiles, same findings, different `pain_points` → different order, same figures | The plan's test for step 3. Unit-tested; never run end to end | Two accounts |
| **V6** | Scoped typecheck with `NODE_OPTIONS=--max-old-space-size=8192`, confirming the command **exited** rather than crashed | A bare `tsc` OOMs on this repo and the crash reads as "clean" to a grep | — |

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

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-05 | Created | Recorded what the My Advisor plan has not finished, after steps 0 through 3 landed. F1 corrects the plan's premise that `sampleSize` already reached `DetectionResult`; N1 and N5 record two prescriptions measured and declined with their reasons |
