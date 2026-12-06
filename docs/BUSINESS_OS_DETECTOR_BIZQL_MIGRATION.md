# Migrating an Insight Detector to BizQL

> **Last Updated**: 2026-12-04

## Overview

The 50 insight detectors hand-write their own Supabase queries. BizQL exists to
replace that — its own header names the detectors as one of its three intended
consumers — and none of them used it. This document is the procedure for moving
one across, written from doing the first, with the traps that cost time.

It is deliberately per-detector. There is no sweep: every migration changes what
a real business is told, so each one ends with a before-and-after diff against
live accounts and a decision about anything that moved.

## Table of Contents

- [Why migrate at all](#why-migrate-at-all)
- [The procedure](#the-procedure)
- [Traps](#traps)
- [Worked example](#worked-example)
- [What a migration costs, every time](#what-a-migration-costs-every-time)
- [The cap a migration can walk out of](#the-cap-a-migration-can-walk-out-of)
- [Two things worth doing while you are in there](#two-things-worth-doing-while-you-are-in-there)
- [Progress](#progress)
- [Catalog fields added for this migration](#catalog-fields-added-for-this-migration)
- [Nine fields declared on an entity that cannot be read](#️-nine-fields-declared-on-an-entity-that-cannot-be-read)
- [When the dry run's total moves and the code is innocent](#when-the-dry-runs-total-moves-and-the-code-is-innocent)
- [What the migration FOUND in the data](#what-the-migration-found-in-the-data)
- [Change History](#change-history)

---

## Why migrate at all

Measured 2026-12-04: 50 detector files, 114 raw queries. **105 carry
`.eq('user_id', …)` directly; nine are scoped only by proxy** — an id list or a
subdomain from an earlier scoped read. None of the nine leaks today and each is
one careless edit from doing so. They are pinned by
`everyDetectorQueryIsScoped.guard.test.ts`, whose exemption list may only shrink.

Three things a migrated detector gains:

| Gain | What it replaces |
|---|---|
| **Forced tenant scope** | The compiler puts `user_id` on the outer query and every sub-query, from context. A query cannot name another tenant even if it tried. |
| **The owner's own vocabulary** | `{ $semantic: 'lead' }` resolves through `contacts.stage.semanticColumn = 'stage_type'` into *that* business's stage keys. `CrmColdLeadsDetector` hardcoded `['lead','new_lead','prospect','enquiry']` and, of the eight stage keys in live use, caught one. |
| **One definition per fact** | `invoices.status.semanticTerms.unpaid = ['sent','overdue']`, declared once, instead of the same list in a detector, `semantic-schema.ts` and the chat prompt. |

---

## The procedure

1. **Capture the baseline first.** `npm run insight:dry-run > before.txt`. It is
   read-only and bypasses cooldowns, so every detector reports.
2. **Check the catalog has what the detector needs.** Entity present, every field
   present, and a semantic term where the detector is matching a status or a
   stage. A missing field is **a finding about the catalog**, not a reason to
   keep the raw query.
3. **Replace the read.** `runBusinessQuery({ op: 'find', entity, where, select,
   limit }, { userId, consumer: 'detector' })`.
4. **Narrow the result.** `QueryResult` is a union of four op results; cast once
   to `FindResult` rather than at every read.
5. **Set an explicit `limit`.** A reported count must never be a page size.
6. **Re-run the dry run and diff per detector**, not per account — the script
   does not order accounts deterministically:
   ```
   grep -oE "^   [a-z]+ +[a-z_]+ +n=[0-9]+" before.txt | awk '{print $2, $3}' | sort
   ```
7. **Resolve every change.** A figure that moved is a finding. Either the old
   behaviour was wrong (record why), or the new one is (fix it). Accepting a
   diff you cannot explain is how a silent regression ships.
8. **Rewrite the detector's test to assert the QUERY**, not the rows. The
   invariant worth pinning is that the detector speaks vocabulary and names no
   storage value — a literal creeping back is invisible in a row count on an
   account that happens to use it.

---

## Traps

- **`semanticTerms` is on the FIELD, not the entity.** `CATALOG.entities.invoices.semanticTerms` is undefined; `…invoices.fields.status.semanticTerms` is the real thing.
- **`is_null` / `is_not_null` take no `value`.** They are in `VALUELESS_OPS`.
- **A semantic term resolves to nothing on an unconfigured account, by design.** The compiler's comment defends it: "a business with no 'past client' stage genuinely has no past clients." Before calling that a regression, check whether the account is real — the one that lost a finding had `onboarding_completed = false` and zero pipeline stages, and onboarding seeds them.
- **`catalog.generated.ts` is a snapshot** taken 2026-11-13. `index.ts` fails loudly on drift; regenerate before trusting it.
- **No `agents` entity exists.** 25 entities, none agent-related, so a detector that reads the automation estate cannot be expressed in BizQL today.

---

## Worked example

`CrmColdLeadsDetector`, both reads, fully migrated. Zero `this.supabase` left.

The diff against baseline, resolved rather than accepted:

| Change | Verdict |
|---|---|
| `crm_cold_leads n=6` **gained** | Correct. Account uses `trial` (prospect-type); the hardcoded list missed it. |
| `crm_cold_leads n=7` **gained** | Correct. Account uses `inquiry`; the list spelled it `enquiry`. |
| `crm_cold_leads n=2` **lost** | Correct. The only account with contacts and no pipeline, `onboarding_completed = false`. Classifying a contact by string-matching its stage key would be the guess the declaration exists to avoid. |

52 detections before, 53 after. Nothing threw.

---

## What a migration costs, every time

The read itself is ten minutes. These four are the rest of it, and all four
have bitten:

1. **The detector's own test stops testing anything.** Each one hand-rolled a
   chainable `from()` that returned a fixed array and ignored every filter, so
   once the read moves the mock is never called. Seven suites broke on the
   second batch. There is now one shared stub —
   `lib/business-os/insight/detectors/__mocks__/detectorQuery.ts` — which
   APPLIES the clauses the detector declares (`where` including and/or/not,
   `$semantic` through the real catalog, `order_by`, `limit`, `select`, and
   nested `include`), and throws for an entity nothing seeded rather than
   returning `[]`. Wire a test to it with:

   ```ts
   import * as detectorQuery from '../../detectorQuery';
   jest.mock('../../detectorQuery');
   const stub = detectorQuery as unknown as typeof import('../../__mocks__/detectorQuery');
   ```

   Import the MOCKED specifier, never `../../__mocks__/detectorQuery` directly:
   the latter is type-correct and wrong, a second module instance with its own
   empty store.

   Because the stub really filters, fixtures must carry the fields the query
   asks for. That is the point and it is not free: `OpsServicePerformance`'s
   fixtures needed `is_active` and `created_at`, `ConvDeclineReason`'s needed
   `status: 'declined'`, and `anUndatedActivityIsNotFiftySevenYears` turned out
   to mock `buildClientStageFilter` as `{ stageKeys: ['client'] }` where the
   real function returns `string[]` — a fixture disagreeing with the function it
   stands in for, invisible while the mock ignored `.in()`.

2. **Source guards pinned to a PostgREST call shape fail on a migration that
   changed nothing they care about.** Three did. The fix is never to drop the
   assertion: widen it to accept either carrier and say so in the comment —
   `websiteConversionSources` (the list reaches the filter),
   `attendanceIsReadOffTheMeeting` (the pair never travels alone; attendance is
   asked of `meeting_status`).

3. **`everyDetectorQueryIsScoped`'s proxy list must shrink.** Its own rule.
   Three entries retired in batch two, and two of the three were worse than
   "scoped by proxy" on inspection: `ConvAbandonedBookings`'s two private
   helpers did not take a `userId` at all, and neither read in `WebMissingCta`
   carried an owner filter of any kind.

4. **Fail direction is in the old code's shape, and `detectorRows` throws.**
   `const { data } = await …` with no error branch is a deliberate
   degrade-and-continue in at least four detectors — a failed service-name
   lookup drops the slice, not the finding. Each needs an explicit `try/catch`
   that logs, or the migration silently converts "say it without the name" into
   "say nothing". `ConvNoNextStep` needed more: its five reads each named
   THEMSELVES on failure, which a bare `Promise.all` loses, so it has a `named`
   wrapper.

---

## The cap a migration can walk out of

`rangeCap.source.guard` forbids a single read above 1,000 rows, and it matched
`.range(…)`, `.limit(…)` and `*_PAGE_SIZE` — all three being how a PostgREST
read states a bound. A BizQL read states it as an object property, `limit: 5000`,
which none of those rules see. **Thirty-eight detector files moved to that form
in one night, and every one of their reads left the guard's view: the cap still
there, no longer watched.**

It has a fourth rule now, scoped to files that name `runBusinessQuery`,
`detectorRows` or `detectorFind` — because `limit:` on its own is not
distinctive, and the unscoped first draft flagged a Google Analytics request
body, which is not a database read and which no amount of paging applies to.

It immediately caught a 2,000-row ceiling this migration had introduced
(`CrmColdLeadsDetector`'s `ACTIVITY_CEILING`), lowered to 1,000 to respect the
standing cap rather than carve an exception — the constant's own argument
("only presence matters") is unchanged by it, since the lead ceiling is 500.

**If you migrate a read, check whether a guard was watching its old spelling.**
Three were, in this work: this one, `attendanceIsReadOffTheMeeting`, and
`oneDefinitionOfATakenHour`.

---

## Two things worth doing while you are in there

Neither is required by the migration, and both were found by it.

- **A row count is not `rows.length`.** Every entity has a `maxLimit` (1,000 on
  `page_views`, 100 on `sections`), so a find's length is capped by the catalog
  whether or not the caller asked for a limit — and the cap looks exactly like a
  smaller business. `detectorCount` runs a `compute` and returns
  `{ value, approximate }`; `approximate` means the 5,000-row aggregate scan cap
  was hit, so the figure is a floor. `WebMissingCta` was reporting
  `total_views_30d` off a row count, and `ConvAbandonedBookings` its
  previous-week comparison.
- **An N+1 is usually one `in` clause.** `WebMissingCta` ran a blocks query per
  live page. Batched, it needs the ceiling handled the other way round: a
  truncated read of CTA blocks makes a page look as though it HAS no CTA, so the
  detector refuses rather than reports.

---

## Progress

Measured 2026-12-04 from `everyDetectorQueryIsScoped`'s own progress log:
**23 raw queries left across 8 detector files**, from 114 across 50.

42 of 50 detector files now read entirely through the catalog, and the
proxy-scope exemption list is **EMPTY**, from 7 entries. Every unscoped detector
read is gone: either the compiler forces the owner filter now, or the read went
to a function that does.

`AgentsStoppedDetector` was the last entry, and it did not move to BizQL. It
calls `deadLetteredRuns` instead, which removed the entry AND two defects the
detector shared with that function before it was fixed: the
newest-row-of-any-kind test, which went quiet for the whole of every retry
window, and a 200-row cap shared across 59 agents. One function now answers "is
this agent stopped" for both the card and the agent list, so they cannot
disagree.

### What is left, and why

| File | Raw reads | Blocked on |
|---|---|---|
| `BaseDetector` | 9 | cooldowns, insight writes, `resolveUniqueVisitors` — the base class, not a detector's own read |
| `RetCancelPatternDetector` | 3 | entity `scheduling_meetings` |
| `ConvStageDropoffDetector` | 3 | entity `business_events` |
| `CashCardsExpiringDetector` | 3 | entity `saved_payment_methods` |
| `CashPayoutBlockedDetector` | 2 | entity `stripe_connect_accounts` |
| `AgentsStoppedDetector` | 1 | entity `agents` — its run history reads `deadLetteredRuns` |
| `WebPageNoConversionsDetector` | 1 | **jsonb path** — the rest is migrated |
| `WebMobileConversionGapDetector` | 1 | **jsonb path** — the rest is migrated |

Nothing expressible is left undone. Of the 23, **12 wait on the six entities**,
**2 on a real BizQL limitation**, and **9 belong to `BaseDetector`**, which
reads the insights table for its own cooldown and write path rather than reading
the business.

### The six entities: a recommendation, not a queue

Four of the six should NOT be declared as they stand, because each would hand
the planner a way to be confidently wrong:

| Entity | Why not |
|---|---|
| `scheduling_meetings` | A SECOND appointments entity beside `bookings`. This codebase already warns that counting cancellations off the meetings table rather than the booking mirror "reports every moved appointment as a lost one". |
| `business_events` | `value_usd` holds NATIVE amounts (M1, unfixed at the trigger). Declaring it publishes a column whose name lies about its unit. |
| `agent_executions` | Run statuses carry meaning that lives in code — settled against in-flight, `success` against `completed`. `deadLetteredRuns` and `lastOutcomes` encode it; a planner reading raw rows would count a retry as a failure. |
| `stripe_connect_accounts` | A configuration singleton, like `business_profile`. Configuration belongs to a repository read. |

The remaining two, `agents` and `saved_payment_methods`, each unblock one
detector and each permanently widen what the chat can be asked — "is my chaser
working", "whose card expires". That is a product decision and it is open.

**The jsonb-path gap is a real BizQL limitation, not an oversight.**
`source_metadata->>device_type` and `source_metadata->>capture_page_url` address
a key INSIDE a jsonb column, and BizQL predicates name declared fields rather
than paths within them. Declaring `source_metadata` whole does not help. Both
sites are directly `user_id`-scoped, so nothing about the tenant boundary rests
on convention there.

### The six missing entities

Each needs a `UserScope` decision and widens what the chat can be asked about,
permanently. `agents` in particular changes what an owner can ask about their
own automation estate, which is a product decision rather than a mechanical one.
**Left for a deliberate call.**

---

## Catalog fields added for this migration

22 fields across 12 entities, every one verified against the live schema before
being declared. Labels reuse the wording already in
`lib/business-os/data-export/columnLabels.ts`, so the catalog and the CSV export
cannot disagree about what a column is called.

| Entity | Fields |
|---|---|
| `bookings` | `meeting_status` · `booking_source` · `cancel_reason` · `cancellation_reason` · `cancelled_by` · `payment_currency` · `payment_plan_id` · `updated_at` |
| `transactions` | `processor_fee` · `fee_currency` · `refund_status` · `metadata` |
| `invoices` | `refunded_amount` |
| `installments` | `created_at` · `invoice_id` · `payment_plan_id` |
| `contacts` | `stage_entered_at` · `updated_at` |
| `services` | `collection` |
| `page_views` | `is_owner_view` · `session_id` · `ip_hash` · `subdomain` · `created_at` |
| `pages` | `subdomain` |
| `links` | `destination_type` |
| `sections` | `content` |
| `business_profile` | **none — see below** |

### ⚠️ Nine fields declared on an entity that cannot be read

Nine were added to `business_profile` — the six operational permissions,
`payment_reminder_enabled`, `automations_declined`,
`payment_overdue_reminder_days` — so two detectors could read them through
BizQL. They have been removed.

**`business_profile` is declared `queryable: false`.** `validatePlan` refuses a
`find` or `compute` on it outright: *"holds one row of configuration and cannot
be read with find. Everything it knows is exposed as an action."* So a declared
field there is a field the query layer has promised never to serve.

**The detectors nonetheless worked, and that is the part worth noticing.**
`validatePlan` is the PLANNER's gate; the compiler does not enforce `queryable`,
so `detectorRows({ entity: 'business_profile' })` compiled, ran, and the insight
dry run was identical. It worked by relying on two layers disagreeing about
whether this entity may be read. That is a latent inconsistency, not a
permission.

**They were never visible to the model either.** `catalogPrompt` prints
`f: (not queryable — one configuration row; use the actions below)` for such an
entity and lists no fields at all — a deliberate suppression with its own
comment: *"Listing `f: id company_name vertical` under something that only
answers through actions is an invitation to `find` it."* So the nine bought the
chat nothing.

Both detectors read the profile through
`businessProfileRepository.findByUserId` now, which selects `*` scoped to the
owner: a repository read of configuration, CLAUDE.md rule 1, and better than the
raw `.from('business_profiles')` either of them started with.
`SysAutomationUnadopted` also loses its hand-built column list, so it can no
longer drift out of step with `OPERATIONAL_AUTOMATIONS`.

> **A correction worth recording.** The first version of this note claimed the
> nine fields made `find business_profile` more attractive to the planner and
> caused the `ambiguous-update` scenario (`"update it"`, which must ASK rather
> than guess) to fail. That mechanism is **wrong**: `catalogPrompt` suppresses a
> non-queryable entity's fields, so the model never saw them. Whether
> `ambiguous-update` regressed is NOT established — it may be pre-existing, or
> the ±3-scenario noise the golden set's own guidance warns about. The
> removal stands on the paragraphs above, not on that scenario.

**The rule:** before declaring a field, check the entity's `queryable`. If it is
false, nothing can legitimately read the field, and the only thing a declaration
adds is a read path two layers disagree about.

### Six candidates that DO NOT EXIST

Found by verifying before declaring, and every one was an artefact of reading a
`Promise.all` batch as a single query: `payment_invoices.invoice_id`, `.total`,
`.trigger`; `payment_plan_installments.total`; `scheduling_bookings.paid_at`;
`scheduling_services.code`, `.destination_url`, `.name`. **Do not trust a
column list extracted by regex from a batched read.**

### One new field TYPE

`number[]`, with compatibility `integer[] | numeric[] | bigint[] | smallint[] |
double precision[]`. `business_profiles.payment_overdue_reminder_days` is
`integer[]` and the union had only `string[]`. Declaring it `string[]` would
have typechecked and then lied: a reader comparing day offsets would compare
strings, and `'10' < '9'`. The compiler's `contains` branch was widened to use
containment for both array types — a numeric array reaching the `ilike` branch
is an error inside a detector read.

---

## When the dry run's total moves and the code is innocent

The detection count went 53 to 54 after the last four files, and the plan's R1
rule is that a figure which moved is a finding rather than a result to accept.

It was not the code. Each of the two candidate files was reverted to its `HEAD`
version in turn and the total stayed at **54** both times, so neither change
produced it. Two consecutive runs are then byte-identical per detector, which is
the plan's own stability check (#13).

**The dry run reads LIVE production data**, and these runs were hours apart. One
account crossing one threshold moves the total by one. So the honest reading is
data drift, and the way to establish that is the one used here: revert the
suspects one at a time, then run twice.

The lesson for the next person: **keep the baseline file.** A per-detector diff
answers this in seconds; without it, isolating a single-detection change costs
four dry runs.

---

## What the migration FOUND in the data

Two findings worth more than the migration itself.

- **45 live transactions carry a USD processor fee against an ILS amount.** The
  fee has its own `fee_currency` and on a third of rows it differs from the
  transaction's. `amount - processor_fee` on those rows subtracts dollars from
  shekels, which is INV-8 with live data behind it. Both places that total fees
  today — `finance/takings.ts` and `cash_refund_pattern` — already group by the
  FEE currency and are correct; the catalog field now carries the warning and
  points at `net_amount`, which Stripe computes.
- **`website_pages` stores "is it live" twice**, as `status` text and `published`
  boolean, agreeing on all 14 live rows. Only `published` is declared.

### Three tests that were passing for the wrong reason

All three were invisible while the chainable mocks ignored the clauses:

1. `anUndatedActivityIsNotFiftySevenYears` mocked `buildClientStageFilter` as
   `{ stageKeys: ['client'] }` where the real function returns `string[]`.
2. `CashCancelledUnrefunded`'s "ignores a cancellation from this morning"
   asserted `not.toBeNull()` — the opposite of its own name — and its comment
   said why: "the grace window is applied in the query, which the fixture cannot
   model". It can now, and the assertion matches the sentence.
3. Two cases built two detectors before evaluating either. The stub is shared
   state, so the second seed overwrote the first and both halves of a
   comparison measured the same rows.

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-04 | Created | Written from the first migration (`crm_cold_leads`), with the measured scope, the traps, and the R1 diff procedure. |
| 2026-12-04 | The exemption list reaches empty | `AgentsStoppedDetector` reads `deadLetteredRuns` rather than scanning `agent_executions`, which retired the last proxy entry and removed two defects it shared with that function. Plus the recommendation against four of the six entities. |
| 2026-12-04 | Batch four: 42 of 50 files migrated | The last four expressible files: `ConvServiceRateDrop`, `WebIncompleteContent`, `ToilManualBookingEntry`, `CashRevenueAtRisk`. The proxy exemption list reaches 1 entry. `rangeCap` gained an R4 rule for BizQL `limit:` and retired one baseline entry as genuinely fixed. |
| 2026-12-04 | Batch three: 38 of 50 files migrated | 22 catalog fields added (live-verified), the `number[]` type, `detectorCount`, the six phantom columns, the two data findings, and and the nine `business_profile` fields removed after the chat eval run prompted a closer look at `queryable: false`. |
| 2026-12-04 | Batch two: 21 detectors migrated | Added what a migration actually costs (the four recurring breakages), the shared test stub, `detectorCount`, the per-blocker breakdown of what is left, and the catalog findings recorded rather than acted on. |
