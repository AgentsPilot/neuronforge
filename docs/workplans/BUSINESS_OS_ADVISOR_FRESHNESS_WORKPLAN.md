# Workplan: Business OS Advisor Freshness ("counted at" and recount on change)

> **Last Updated**: 2026-12-10

**Developer:** Dev
**Requirement:** owner request, ClickUp `1gaepaw0wet` ("if I moved 1 lead to other status, should the advisor disappear?"). No BA requirement MD yet; this design is the input for one.
**Date:** 2026-12-09
**Status:** F-1 SA Code Approved for QA; F-2a Code Complete (uncommitted, see [§8.2](#82-f-2a-implementation-2026-12-10)); F-2b and F-3 Planning (RR-1 to RR-10 folded 2026-12-10). Owner decisions OD-1 to OD-11 recorded 2026-12-10 ([§13](#13-open-questions)); copy approved ([§4](#4-copy-for-owner-approval)). SA workplan review 2026-12-10: approved with conditions; RC-1 to RC-13 folded into §5, §7, §9, §10 and §12, and [Environment changes](#environment-changes) added, for SA's re-check of those sections before F-2 starts.
**Branch:** F-1 was written in the main workspace on `fix/one-chat-stack`, beside other uncommitted work, at the owner's direction; RM moves it to `fix/advisor-counted-at` (or ships it with that branch's work) at commit time. F-2 and F-3: RM creates one per slice at kickoff (proposed names in [§8](#8-slices)).

## Overview

The advisor card "Your Sales Pipeline is Stalling" (the `pipeline_stall` correlated story, with `conv_no_next_step` "12 Leads with No Next Steps" and `conv_pipeline_stuck` among its parts) kept saying 12 after the owner moved a lead. The cause is the schedule: `/api/cron/insight-detect` runs once a day (`30 3 * * *`, 03:30 UTC, which is 05:30 in Israel in winter and 06:30 in summer), so every card is a snapshot of that run. The owner chose both remedies: (1) the card says when it was counted, and (2) when the owner changes something a card counts, the card is recounted within seconds, so the number drops and the card closes when nothing qualifies. This workplan designs both, recommends an on-read recount triggered by the dashboard and gated by a cheap "did anything change" probe, and lists the slices, tests, the one migration, risks and open questions.

---

## Table of Contents

1. [What exists today](#1-what-exists-today)
2. [Recommendation in brief](#2-recommendation-in-brief)
3. ["Counted at": source and placement](#3-counted-at-source-and-placement)
4. [Copy for owner approval](#4-copy-for-owner-approval)
5. [The recount mechanism](#5-the-recount-mechanism)
6. [Options considered](#6-options-considered)
7. [Scope: detectors first, the rest later](#7-scope-detectors-first-the-rest-later)
8. [Slices](#8-slices)
9. [Tests](#9-tests)
10. [Migration](#10-migration)
    - [Environment changes](#environment-changes)
11. [What must not change](#11-what-must-not-change)
12. [Risks](#12-risks)
13. [Open questions](#13-open-questions)
14. [SA Review Notes](#sa-review-notes)
15. [QA Testing Report](#qa-testing-report)
16. [Commit Info](#commit-info)
17. [Change History](#change-history)

---

## 1. What exists today

Read from code on 2026-12-09 (branch `fix/one-chat-stack`, uncommitted tree).

| Piece | What it does | Relevance |
|---|---|---|
| `app/api/cron/insight-detect/route.ts` | Per user, serially: `buildBusinessState` → `DetectorEngine.runForUser` → coverage / `handled_by` / `learned` / `entity_partition` attached to `processParameters` → `InsightPrioritizer.getTopInsights(…, 10)` → `repository.createBatch` → `saveCorrelationResults` → `resolveStaleInsights` (outside the audited AI action). One `runAiAction` per business, `actionType: 'insight_run'`, `trigger: 'scheduled'` | The only writer of card figures today |
| `InsightRepository.create` | Finds the open row for the detector (`SAME_FINDING_STATUSES`) and UPDATES it; otherwise INSERTS with an LLM narration. On update, `restateIfChanged` re-narrates (LLM, `insight_content`) only when `current_value`, `affected_count` or `estimated_impact_usd` moved. Writes `detected_at = detection.detectedAt` on both paths | The "12" in the title is LLM prose; a recount from 12 to 11 costs one narration |
| `InsightRepository.createCorrelatedInsight` | Same shape for stories: update the open `correlated_<pattern>` row; re-narrate (`correlated_insight`) when severity, impact or the contributor set moved; recount `affected_count` as the distinct union of children | A recount of a child moves the story's impact (`conv_no_next_step` impact is `opportunityValue(count)`), so the story is re-narrated too |
| `resolveStaleInsights` | Closes open cards whose detector did not fire; protects `dark` / `cooldown` silences and live snoozes; a `threw` silence no longer protects | The recount must apply the same "silence is not resolution" rule |
| `lifecycle/mayRaiseAgain.ts` | An OPEN card is never on cooldown | Open cards are re-counted every nightly run, so `detected_at` is the last count |
| `recheckForEntity.ts` (`recheckInsightsForEntity`) | Called only from `PUT /api/crm/tasks/[id]` on complete/cancel. Re-runs each detector naming the entity via `rerunForReading`; **closes** a card whose detector no longer fires; a card that still fires is **left for the nightly run to restate** | This is today's partial answer, and exactly why 12 stays 12: it can close, never recount. It also bypasses vector gating (calls `detector.evaluate` directly) |
| `trg_contact_events` (migration 20261006c) | DB trigger writing `contact.created` / `contact.stage_changed` to `business_events` from every write path | A durable change signal exists for contacts, but not for tasks or activities |
| `InsightAdvisorCard.tsx` | Receives the full row (`findActive` selects `*`), so `detected_at` is already on the client. Header = eyebrow (`.adv-ey`) + category badge + pager; title below | No server change is needed to show "counted at" |
| `useBusinessTimezone()` (`lib/business-os/LanguageContext.tsx`) | The owner's clock from `user_preferences.timezone` | The authority for the displayed hour (CLAUDE.md, Currency and Timezone) |
| `aiActionAudit.ts` | `insight_run` is declared `isCharged: true`; `AiTrigger = 'user' \| 'scheduled' \| 'external'` | A recount narration is charged to the business (OD-3) |

**A finding that changes the owner's expectation.** `conv_no_next_step` excludes only terminal stage types (`past_client`, `lost`, `archived`). A contact moved to a **client** stage (for example one named "active") is still counted if they have no future booking and no open task. So even a perfect recount would leave that card at 12; only `conv_pipeline_stuck` (which also excludes `client` stage types, and whose clock restarts on `stage_entered_at`) would drop. The card's noun "Leads" is the narrator's word, not the detector's. **Decided 2026-12-10 (OD-1):** `conv_no_next_step` will exclude `client` stage types too, as `conv_pipeline_stuck` does. This is a detector change in F-2 and changes the nightly count as well, not only the recount.

---

## 2. Recommendation in brief

- **"Counted at":** render the card's own `detected_at` in the owner's timezone and language, as a muted line under the title. UI only, no migration.
- **Recount:** option (b+), on-read and change-gated. When the dashboard loads, regains focus, or the app reports an in-app contact/task/booking change, the client calls one authenticated `recount` action. The server takes a short per-user lease, runs a cheap probe ("has any table these cards read changed since they were last counted?"), and only then re-runs the detectors behind the open cards, plus the other members of any story they belong to. It updates or closes **existing open cards only** (never inserts a new card), re-correlates the stories it fully covers, and the client refetches.
- **Why this one:** it covers every write path (CRM drawer, kanban, chat, agents, a client booking) without touching any of them, costs nothing when the owner is not looking, spends an LLM call only when a figure actually moved, and needs one small migration. A durable event-fed queue (option a) is the right long-term shape, but its latency is a cron tick, it narrates for businesses nobody is looking at, and the event-driven migration is held.

---

## 3. "Counted at": source and placement

### 3.1 Which timestamp

| Column | Meaning | Use it? |
|---|---|---|
| `detected_at` | Set from `detection.detectedAt` (`new Date()` in `BaseDetector.createDetectionResult`; `InsightCorrelationEngine` for a story) on **every** insert and update. An open card is never on cooldown, so each nightly run that processes the business rewrites it | **Yes.** It is the moment the figure on screen was counted |
| `updated_at` | Moves on status changes (resolve, snooze, view paths) as well as on detection | No: a "viewed" stamp would read as a recount |
| `created_at` | When the finding was first raised, possibly weeks ago | No |
| Last detect run per user | Not stored per user (only `detection_run_id` on the row and the cron run record) | No: a business deferred by the run budget (`usersRemaining`) would be told it was counted when it was not |

Honesty follows from the column: a business skipped by the run budget, or a run that failed for that business, shows yesterday's (or an older) time, which is true. That is why the copy has a "yesterday" and a dated form.

**Story cards** show the story row's own `detected_at`. Parts listed inside a story do not carry their own time: the nightly run and the recount ([§5.4](#54-stories)) always count a story and its parts together.

### 3.2 Where it renders

`components/business-os/insight/InsightAdvisorCard.tsx`: a new muted line (`11.5px`, `var(--v2-text-secondary)`, same font rule as the eyebrow `<small>`) directly **under the card title**, on open cards only. Not in the eyebrow `sub`, which already carries stage text on several card states. Not on the setup card (no row), the idle card, or a closed card (the closed state has its own line).

Formatting lives in a pure helper, exported from `InsightAdvisorCard.tsx` itself in F-1 (the F-1 brief limited the files touched to the card, the three dictionaries and new tests; it can move to `lib/business-os/insight/visible/countedAt.ts` when F-3 needs it outside the card):

```typescript
countedAtLabel(detectedAtIso, now, timezone, language): { key: CountedAtKey; time: string; date?: string } | null
```

The line itself is a small `CountedAtLine` component in the same file, rendered only when the row has a `detected_at`, so the timezone hook runs only when there is a stamp to show.

- `today_morning` when the business-local date is today and the local hour is before 12:00; `today` otherwise; `yesterday`; `date` for anything older. Day boundaries through `businessDateKey` (`lib/scheduling/businessTime.ts`), never the browser's clock.
- Time as 24-hour `HH:mm` in the business timezone for all three languages (matches the owner's "05:30").
- Returns `null` for a missing, unparseable or future stamp (the line is omitted, never invented). "Future" allows two minutes of clock difference: `detected_at` is the server's clock and `now` is the browser's, and a laptop a minute behind would otherwise drop the line right after a count. Within that allowance a stamp just past midnight is read as today.
- `{date}` is `Intl.DateTimeFormat` with `day: 'numeric', month: 'short'` in the business zone, locale `en-GB` / `he-IL` / `es-ES` (the `WeeklyReview` mapping): "5 Dec", "5 בדצמ׳", "5 dic".
- When `user_preferences.timezone` is NULL the language context falls back to the browser's zone, so the hour is a guess in that one case (SA optimisation note); said in the helper's header.
- Strings come from the three dictionaries (`lib/business-os/translations/{en,he,es}.ts`), keys `insight.counted.*`. The helper returns a key and parameters, not prose (skill rule 8).

### 3.3 A card recounted mid-day

After a recount `detected_at` is the recount time, so the line simply reads "Counted today at 14:12" / "נכון להיום, 14:12". **Decided 2026-12-10 (OD-2):** no separate "after your changes" wording and no recount marker on the row.

---

## 4. Copy for owner approval

No em dash. Hebrew is gender-neutral: the noun phrase "נכון ל…" ("as of") avoids any verb agreeing with the reader or with the card's noun; "שלך" is unmarked in writing. `{time}` is `HH:mm` in the business timezone; `{date}` is day and short month in the owner's language.

| Key | English | Hebrew | Spanish |
|---|---|---|---|
| `insight.counted.today_morning` | Counted this morning at {time} | נכון לבוקר, {time} | Recuento de esta mañana, a las {time} |
| `insight.counted.today` | Counted today at {time} | נכון להיום, {time} | Recuento de hoy, a las {time} |
| `insight.counted.yesterday` | Counted yesterday at {time} | נכון לאתמול, {time} | Recuento de ayer, a las {time} |
| `insight.counted.date` | Counted on {date} at {time} | נכון ל-{date}, {time} | Recuento del {date}, a las {time} |
| `insight.counted.checking` (shown only while a recount runs over one second) | Checking for changes | בודקים אם משהו השתנה | Comprobando cambios |

**Approved by the owner 2026-12-10 (OD-5)**, with one correction applied above: Hebrew `today_morning` is "נכון לבוקר, {time}". Spanish "a las" is approved for every hour, including 01:xx. The `recounted` key is dropped (OD-2). A card closed by a recount leaves the carousel silently, with no note (OD-4).

---

## 5. The recount mechanism

### 5.1 Trigger (client)

`hooks/useInsights.ts` calls the dedicated route `POST /api/business-os/insights/recount` (Q-SA1 ruling; built with the `new-api-route` skill, `runtime = 'nodejs'`, `maxDuration = 60`). The body is `z.object({}).strict()`: any key, ids included, is a 400 and the repository is never called. The route writes no separate `AuditTrailService` entry: the `runAiAction` entry is the record when a figure moved, and the nightly sweep writes none for a closure; the waiver and its reason go in the route header. The route folder is outside the existing insights POST on purpose, because that file reads quiet state (`learnQuiet`, `withoutQuiet`, `AdvisorQuietStateRepository`).

The hook calls it:

1. after the first successful dashboard GET;
2. on `visibilitychange` to visible / window `focus` (the owner returns from the CRM tab or page);
3. on in-app change events the CRM drawer, kanban and task UI dispatch (a `business-os:records-changed` window event, following the existing `business-os:automation-installed` precedent).

Single-flight per tab, and the client never sends ids: the server derives everything from the session. The answer is `{ changed: number, busy?: boolean }`, where `changed` is the number of cards written or closed (SA optimisation note), so the refetch and the QA check can tell "nothing moved" from "something moved". When `changed > 0`, the hook refetches the cards. The dashboard renders immediately from the stored cards; the recount never blocks first paint.

### 5.2 Gate (server)

In order, all cheap, all scoped `.eq('user_id', userId)` with `userId` from `supabase.auth.getUser()`:

1. **Lease.** `claim_insight_recount(p_user, p_lease_seconds, p_min_gap_seconds)` (migration [§10](#10-migration)) returns `{ claimed, lease_token, counted_from }`. It refuses when a recount holds the lease, or when the last one started under `p_min_gap_seconds` ago (proposed 10 s, absorbs a burst of drags); both conditions are required together (RC-1). Every exit after a successful claim calls `finish_insight_recount(p_user, p_token, p_ok)`: `p_ok = true` only when the run completed, `false` on any thrown error (RC-2). **Fail closed (RC-4):** an RPC error, or the function missing on the database, means no recount at all: answer `changed: 0`, log at `warn`, and leave the card to the nightly run. A recount never runs without a lease. New rows are FK-checked even though `insight_recount_state_business_fk` is `NOT VALID` (that only skips existing rows), so a user with no `business_profiles` row gets an RPC error from the claim and fails closed: intended (RR-10).
2. **Scope.** Open cards (`OPEN_STATUSES`, live snoozes excluded as in `openInsightsNaming`) whose detector declares `recountInputs` ([§5.3](#53-what-is-recounted)). None → finish with `p_ok = true`, answer `changed: 0`.
3. **Probe (RC-3, RC-13).** For each input table named by the scoped detectors, one `select id … .eq('user_id', userId).gt(<change column>, counted_from).limit(1)`, through the new `InsightRecountRepository` (RC-13c). `counted_from` is the `last_started_at` of the last **successful** recount, on the **database** clock, stamped by `finish` when `p_ok`. It is never `last_finished_at` (later than the run's reads, so a change committed during a recount would never be seen again) and never `detected_at` (the app clock, compared against `updated_at` on the database clock). No state row, or a null `counted_from`, means **run** (fail toward counting, as `mayRaiseAgain` does). Nothing changed → finish with `p_ok = true`, answer `changed: 0`. This is what makes "moved a lead 30 seconds after the last recount" still recount, without re-running detectors on every focus event.
   - Only a column that moves on **edit** is probed. `created_at` is never a stand-in for edits (RC-13a); a declared input with no change column is refused by the `recountInputsMatchReads` guard.
   - Clock-driven changes are invisible to the probe (R-9): the nightly run is their backstop, and "counted at" keeps the card honest about it.

### 5.3 What is recounted

- **Declared, not hardcoded.** A new optional `recountInputs?: RecountInput[]` on `DetectorDefinition` (`'contacts' | 'pipeline_stages' | 'activities' | 'tasks' | 'bookings' | 'invoices' | …`), named in the `detectorRows` entity vocabulary each detector already uses. A detector without it is never recounted (fail quiet: the nightly run still covers it). A source guard asserts each declared input matches an entity the detector's file actually reads.
- **What `recountInputs` decides (Q-SA4).** It decides what can **trigger** a recount, not what may run in the closure. All seven `pipeline_stall` members declare it in F-2.
- **Closure over stories.** Start from scoped detectors whose inputs changed; add every member (required and optional) of each `CORRELATION_PATTERNS` entry any of them belongs to, **but only for patterns that have an open story card that is not on a live snooze** (Q-SA4). Otherwise `crm_cold_leads` (also optional in `funnel_breakdown`) would pull in four more detectors for a story the recount may not write. For `pipeline_stall` that is `crm_cold_leads`, `conv_pipeline_stuck`, `conv_followup_overdue`, `sales_stalled`, `sales_reply_slow`, `conv_no_next_step`, `conv_stage_dropoff`. Pure function, unit-tested.
- **Run through the engine, not around it.** `DetectorEngine.runForUser(userId, state?, opts?: { only?: ReadonlySet<string> })` (Q-SA7: an options object; the default path is unchanged), so vector gating, cooldown silences and `threw` handling are exactly the nightly ones. Outcomes and silences are recorded only for detectors inside `only`; detectors outside it are not marked `dark`. An id in `only` that is not registered is logged at `warn`. Not `rerunForReading`, which bypasses the vector gate. `buildBusinessState` is skipped in slice F-2 (detectors read for themselves, as they already do when the state fails to build); see [R-4](#12-risks).
- **One engine per recount (RC-10).** `DetectorEngine` keeps `lastSilences`, `lastOutcomes` and `lastEvaluatedCount` on the instance, each detector keeps a cooldown-skip flag, and `getCorrelationEngine()` is a process-wide singleton with a mutable `setLocale`. Two owners recounting on one warm instance would read each other's outcomes. The recount constructs `new DetectorEngine(supabaseServer)` and `new InsightCorrelationEngine()` per call and never holds either at module level. The cron is unchanged.

### 5.4 Writes

Per detector in the closure that **has an open card**:

| Engine outcome | Recount does | Same as nightly? |
|---|---|---|
| fired | `InsightRepository.refreshOpen(userId, detection, ids)`: the update branch of `create` only (new method sharing its body). Figures, `affected_*`, `detected_at` refreshed; `restateIfChanged` re-narrates if a figure moved; `priority_score` kept; `process_parameters` **merged exactly as RC-9 defines** (below) ([R-3](#12-risks)). Status-filtered on the write. **Never inserts** | Update path: yes. Ranking and partition: kept from the night |
| quiet (looked, found nothing) | Resolve that card with the **live-snooze-safe** write (RC-6, below) | Yes, plus the snooze guard |
| dark / cooldown / threw | Nothing | Stricter than nightly for `threw` (nightly now sweeps it; a recount leaves it to the night) |

A detector that fires with **no** open card creates nothing: new findings stay with the nightly run (they need the prioritizer cut, partition and the full narration). This also removes the duplicate-insert race between two recounts.

**The `process_parameters` merge (RC-9), exactly:**

```typescript
{ ...freshDetection.processParameters,
  // each carried from the stored row only if present there:
  handled_by, learned, coverage, entity_partition }
```

Not `{ ...stored, ...fresh }`: a key the detector stopped emitting (`stage_breakdown`, `avg_days_stuck`, read by `LiveDashboard` per H18) would survive stale. The four carried keys are the cron-attached ones the recount does not recompute.

**The resolve write excludes live snoozes (RC-6).** `OPEN_STATUSES` includes `snoozed`, so the `resolveByIds` filter alone does not protect a card the owner snoozed between the scope read and the write. Every recount resolve (card and story) filters on the write itself: status `new` or `viewed`, or `snoozed` with `snoozed_until <= now()`. A new repository method (or an option on `resolveByIds`) carries that filter; the nightly sweep is unchanged.

**Stories (RC-7, RC-8).** `correlate(closureDetections)` on the per-recount `InsightCorrelationEngine` with the owner's locale; for each pattern whose full member set is inside the closure and which has an open, not live-snoozed story card:

- **Order.** Refresh and resolve the member cards first, then the story, because `distinctSubjectsOf` reads the stored children. Contributors = member cards that fired and are open.
- **Matched → update only.** The update branch of `createCorrelatedInsight` is extracted as `refreshOpenCorrelated` (update-only, status-filtered on the write, as `refreshOpen` is), and the nightly path calls the same body, so the two cannot drift. It re-narrates only if severity, impact or the contributor set moved. Calling `createCorrelatedInsight` itself is not allowed in a recount: it inserts when no open story is found (for example, a story dismissed mid-recount), which would break "never creates".
- **Not matched → resolve only on evidence.** The story is resolved (with the RC-6 write) only when **every required member that did not fire was `quiet`** in this recount. If any required member was `dark`, `cooldown` or `threw`, the story is left for the night. This is stricter than the night, as the recount already is for `threw`.
- A pattern with no open story is never created by a recount.

### 5.5 AI cost, attribution and audit

- LLM calls only when a figure moved: one `insight_content` narration per moved card and at most one `correlated_insight` per story. Moving one lead in the reported case: `conv_pipeline_stuck` card (count moved) + `pipeline_stall` story (impact moved) = 2 gpt-4o-mini-class calls, model resolved from DB settings as today. With OD-1, `conv_no_next_step` drops too when the lead moves to a client stage, which adds a third.
- Wrapped in one `runAiAction` per recount, `area: 'insights'`, `trigger: 'user'`, `accountId: userId` from the session, `groupId = newBosGroupId()` minted per recount and logged where minted (H11 invariant: one group per business per action), and a separate fresh `runId` for `detection_run_id` (never the group, per the `InsightRunIds` comment).
- **New declared action type `insight_recount` (Q-SA2)**, following the `insight_hypothesis_run` precedent: `area: 'insights'`, `audience: 'owner'`, `isSetup: false`, `isCharged: true`. It reuses the catalogued calls `insight_content` and `correlated_insight`: no new call name, no new area, no new policy entry. **Diary labels approved by the owner 2026-12-10 (OD-7):** en "Recounted your advisor cards", he "ספירה מחדש של כרטיסי היועץ", es "Recuento de las tarjetas del asesor".
- **Charged to the business (OD-3, 2026-12-10)**, exactly like the nightly `insight_run`; the narration on a moved figure is kept. An action with no call writes no entry and no charge, so a recount that only closes cards costs nothing. Settings are resolved inside the repository's existing narrators. The `insight-llm-attribution` suite gains a recount case (`area`, call name, account, group). Follow the `bos-llm-call-standards` skill in F-2.
- No recount and no LLM call happens when the probe finds nothing, which is the common case on a focus event.

### 5.6 Concurrency

| Case | Handling |
|---|---|
| Two tabs, or a drag burst | Lease plus `p_min_gap_seconds`; client single-flight. The loser answers `changed: 0, busy: true` and the client retries once after the gap |
| Recount and the 03:30 cron on the same user | Both only update rows by id with figures from the same data, so last writer wins with equivalent values. The cost is a possible duplicate narration around 05:30 local. **The cron is untouched in F-2 (Q-SA3):** it takes no lease, because "log and proceed" guarantees nothing and adds a round-trip per business inside the H5 budget. Revisit only if F-4 shows otherwise |
| Recount racing a dismiss | `refreshOpen`, `refreshOpenCorrelated` and the resolve write filter on status on the write, so a card dismissed a moment earlier is not reopened, re-closed or re-created (RC-7) |
| Recount racing a snooze | The resolve write excludes live snoozes on the write itself (RC-6), so a card snoozed between the scope read and the write stays snoozed |
| A run that outlives its lease | `finish` acts only `WHERE lease_token = p_token` (RC-2), so it cannot clear the next run's lease; a failed run (`p_ok = false`) releases the lease without advancing `counted_from` |
| Serverless freeze | The route awaits the recount before answering (no `waitUntil` in this setup), bounded by `maxDuration = 60`; lease (proposed 90 s) longer than `maxDuration` so a killed run frees itself |

### 5.7 Tenant isolation

Service role is needed (the detectors and the repository run under `supabaseServer`, as in `recheckForEntity.ts` and the cron). The caller supplies **no** ids: `userId` comes from the session only, every read and write keeps `.eq('user_id', userId)`, and `refreshOpen` / `resolveByIds` re-filter by `user_id` on the write. The lease RPCs are `SECURITY DEFINER`, take the user id as a parameter, and are `REVOKE ALL … FROM PUBLIC, anon, authenticated` with `GRANT EXECUTE … TO service_role` (RC-4: functions are granted to PUBLIC by default and `anon` / `authenticated` inherit that; 20261001 and 20261004 are the precedent), so only the server calls them. SA found none of the `tenant-isolation-guard` step 1 conditions apply (no caller-supplied id, no trigger fired by these writes, no `upsert` from caller data), so the scoped repository is sufficient. A route test proves a body carrying `user_id` / `insightId` is a 400 and the repository is never called. Follow the `tenant-isolation-guard` skill in F-2/F-3.

---

## 6. Options considered

| Option | For | Against | Verdict |
|---|---|---|---|
| **(a) Write-path triggered, durable queue.** DB triggers on `crm_contacts`, `crm_tasks`, `scheduling_bookings` upsert a per-user `insight_recount_requests` row (coalesced, so debounced by construction); a cron claim-drains it (`durable-queue-drain` §8.1) | Every path covered; durable; the long-term event-driven shape | Latency is a cron tick (1 minute at best), not seconds. Recounts and narrates for businesses nobody is looking at (agents touch contacts all day), so LLM spend grows with activity, not attention. New cron, triggers on three hot tables, and the event-driven migration is held | Later, when the event-driven migration resumes |
| (a') Write-path, inline in each route (the `recheckForEntity` shape) | Immediate | Adds seconds of detector work and LLM narration to every contact save and kanban drag; misses chat, agents and public bookings unless each is edited | No |
| **(b) On-read, change-gated** (recommended) | Covers every path by reading tables; zero cost when unseen; seconds after the owner looks | Not fresh for surfaces that do not trigger it (email briefing); one more request per dashboard visit | **Recommended** |
| (b-) On-read, age-gated only ("older than N minutes") | Simplest | Misses a change made one minute after a recount for N minutes; re-runs detectors on every focus past N | Folded into (b) as the min-gap |
| (c) Deterministic number in the title (render `affected_count` instead of LLM prose) | Removes the narration cost of a recount | Large copy change across 50 detectors; does not close cards; not what was asked | Out of scope; noted as a cost lever |

---

## 7. Scope: detectors first, the rest later

**F-2 / F-3 scope (the reported card):** `conv_no_next_step`, `conv_pipeline_stuck`, `sales_stalled`, `crm_cold_leads` and the `pipeline_stall` story. The closure pulls in `conv_followup_overdue`, `sales_reply_slow` and `conv_stage_dropoff` for correlation; all seven declare `recountInputs` in F-2 (Q-SA4).

**The governing principle (OD-6, 2026-12-10):** when an issue creates a Needs-you card or an advisor card and the owner fixed it, it must not alert them again. OD-1 is this rule applied to `conv_no_next_step`. **Scope moved (RR-3):** FU-1 to FU-4, and FU-5 on the Needs-you side, are no longer follow-ups; they are slice **F-2a** ("handled is not counted", [§8](#8-slices)), with the owner's answers OD-8 to OD-11 ([§13](#13-open-questions)). F-4 no longer carries them.

**One definition of "a next step" (RR-6).** `conv_no_next_step`, `crm_cold_leads` and `conv_pipeline_stuck` all ask whether anything is going to happen with a person, so they share one helper, `lib/business-os/insight/detectors/nextStep.ts` (`contactsWithANextStep`): a booking with status not `cancelled` and `start_time >= now`, or a task in `$semantic` `open`. Presence reads only, under the detector row ceiling; a truncated read can only over-count (fails toward alerting); a failed read throws, naming its source. A source guard pins that all three import it and keep no booking or task read of their own. Moving `ConvNoNextStepDetector` onto it was a read-for-read swap.

**One definition of "answered" and "no longer an enquiry" (OD-9 to OD-11, FU-5).** `sales_stalled`, the Needs-you gap `enquiry_unanswered` and `ageOutEnquiries` change together (SA), through one import-free module, `lib/business-os/leads/enquiryAnswered.ts`:

| Owner's words (OD-9) | Exact source in the code |
|---|---|
| an email sent to the person | `crm_activities.activity_type` in `email` (chat send, invoice note, email automation), `email_sent` (timeline filter type), `reply_sent` (reply from the Needs-you card), `booking_link_sent`, `booking_link_chase` |
| a call logged | `call` |
| a meeting booked | any `scheduling_bookings` row for the person; a logged `meeting` activity |
| a quote sent | `proposal_sent` (`ProposalSendService`) |
| never (arrival rows) | `enquiry_received`, `lead_alert_sent`, `contact_created`, `quote_requested` (`ENQUIRY_ARRIVAL_ACTIVITIES`; a test proves the two lists never meet and that every reader asks only for answer types) |

"After it arrived" is `activity_date >= contact.created_at - 5 min` (clock skew between the app and the database); an undated answer still counts, as it always did; a booking counts at any time (the arrival is the contact row's creation). OD-10: stage types `client`, `lost`, `archived` close it; `past_client` stays an enquiry. OD-11: 14 days on both surfaces (`ENQUIRY_WINDOW_DAYS`; `ENQUIRY_UNANSWERED_DAYS` now aliases it). `ANSWERED_ACTIVITIES` in `gaps/definitions.ts` now aliases `ENQUIRY_ANSWER_ACTIVITIES`.

| Detector | Reads (from its file) | `recountInputs` |
|---|---|---|
| `conv_no_next_step` | contacts, pipeline_stages, activities, bookings (future), tasks (open). **OD-1 change in F-2:** also exclude `client` stage types (`CLIENT_STAGE_TYPES` from `lib/crm/StageTypeUtils.ts`, beside its local terminal set). Applies to the nightly run as well, so the next 03:30 count drops for every business with client-stage contacts lacking a next step. **Guarded by RC-11** (below) | contacts, pipeline_stages\*, activities, bookings, tasks |
| `conv_pipeline_stuck` | contacts (`stage`, `stage_entered_at`), stage types via `getStageKeysByType` (= `pipeline_stages`), **activities**; after F-2a also bookings and tasks (next step, FU-3) | contacts, pipeline_stages\*, activities, bookings, tasks |
| `sales_stalled` | contacts (form sources, `stage`, 14-day window), `crm_activities` (the answer types, RR-1: booking-link sends are activity rows, not a separate table), bookings; after F-2a also `pipeline_stages` (OD-10) | contacts, pipeline_stages\*, activities, bookings |
| `crm_cold_leads` | through `runBusinessQuery` (BizQL): contacts (`$semantic` stage, resolved through `crm_pipeline_stages`) and **activities** (RR-1: not "stage events"); after F-2a also bookings and tasks (FU-2) | contacts, pipeline_stages\*, activities, bookings, tasks |
| `conv_followup_overdue` | tasks; contacts (names, and `stage` after F-2a); `pipeline_stages` (OD-8) | tasks, contacts, pipeline_stages\* |

`recountInputsMatchReads` (F-2b) must recognise all three read styles in these files: `detectorRows({ entity })` (including through `nextStep.ts`), `runBusinessQuery({ entity })`, and `getStageKeysByType` (= `pipeline_stages`).

\* **`pipeline_stages` is conditional (RC-13a).** `crm_pipeline_stages` shows only `created_at` in its migrations. If the live table agrees at F-2 kickoff, `pipeline_stages` is dropped from every declaration and a stage-type edit is seen at night; `created_at` is never probed as a stand-in for edits.

**F-2a and the outcome loop (RC-11, as corrected by RR-2).** `MeasurementService` measures by re-running the detector (or, for a gap-paired detector, reading the gap) and compares with figures **stored** on the card. An acted card's `affected_count` is frozen at its last detection (`acted` is not in `SAME_FINDING_STATUSES`), so the straddle is decided by **when the stored figure was counted, not when the owner acted**: a card counted at 03:30 under the old code and acted on after a 10:00 deploy would be credited with a fall it did not earn. Implemented the preferred way, with no deploy date:

- `DetectorDefinition.definitionVersion` (optional); `lib/business-os/insight/detectors/definitionVersions.ts` holds `DETECTOR_DEFINITION_VERSIONS` (all five F-2a detectors at **2**) and is the one source the detectors and the sweep read.
- `BaseDetector.createDetectionResult` stamps `process_parameters.definition_version` for a detector that declares one. A row without the stamp reads as version 1. The RC-9 merge (F-2b) carries the fresh stamp on a recount, because the stamp is part of the fresh detection's parameters.
- `MeasurementRepository.findDue` reads the stamp into `DueInsight.definitionVersion`; `measureOne` refuses **both** fallbacks (gap and re-run) when it differs from the current version, for acted and dismissed outcomes alike, and records `unmeasurable`. Stricter than SA's minimum (which guarded the gap fallback only when its baseline is the stored `affected_count`): `conv_followup_overdue`'s gap pair is `enquiry_unanswered`, whose own definition changed in the same slice, so even a gap size taken at action is the old population. `detected_at` is not needed in `findDue` with a version stamp.
- The series path (`derived_metrics` via `comparableAcross`) is unchanged: those series are computed by `MetricsComputeService`, not by the detectors F-2a changed.
- Headers updated in all five detectors; module doc change history and the PR note say the nightly counts change platform-wide.

**Later (F-4):** the money cards (an invoice paid should close `cash_ar_overdue`), booking-driven retention cards, `conv_followup_overdue` from tasks (this would subsume `recheckInsightsForEntity` in the task route), My Day's advisor cards, and the email briefing (a morning snapshot by nature; it should carry the same "counted at" wording rather than recount).

Change columns per input (`updated_at` on contacts, tasks, bookings, stages; `created_at` on activities) are **unverified against the live schema**. F-2 starts with `npm run schema:check` and the `business-os-schema-check` skill. Hard deletes do not move any column, so a deleted contact is only seen at night ([R-5](#12-risks)).

---

## 8. Slices

| Slice | Branch (proposal) | Content | Path |
|---|---|---|---|
| **F-1** "Counted at" ✅ code complete | `fix/advisor-counted-at` | `countedAtLabel` helper and `CountedAtLine` in `InsightAdvisorCard.tsx`; the five approved `insight.counted.*` keys in en/he/es; render test ([§8.1](#81-f-1-implementation-2026-12-10)) | UI-only short path; no server change |
| **F-2a** Handled is not counted ✅ code complete | `fix/advisor-handled-not-counted` | OD-1 (`conv_no_next_step` excludes client stage types); FU-1 with OD-9, OD-10, OD-11 (`sales_stalled`, the Needs-you gap `enquiry_unanswered` and `ageOutEnquiries` on one shared "answered" / closed-stage / 14-day definition); FU-2; FU-3; FU-4 per OD-8; FU-5 per OD-10; the shared next-step helper (RR-6); the definition-version guard (RR-2) for all five; detector headers; module doc change history; PR note on the nightly change and the `pipeline_stall` effect (R-1). **No migration, no environment change, no LLM change** ([§8.2](#82-f-2a-implementation-2026-12-10)) | Merges first |
| **F-2b** Recount engine | `fix/advisor-recount-engine` (branches **after** the uncommitted chat-removal work on `fix/one-chat-stack` lands, RC-12, **and** after F-2a merges, so it declares the narrowed reads of RR-1) | Migration 20261155 with its pre-check, checker, rollback and text test, the generated cleanup 20261156, and the registrations (RC-5, [§10](#10-migration)); `InsightRecountRepository` (lease RPCs with token, probe; RC-2 to RC-4, RC-13c); `recountInputs` on `DetectorDefinition` + all seven `pipeline_stall` members; `DetectorEngine.runForUser` options object (Q-SA7); `InsightRepository.refreshOpen` (update-only, RC-9 merge) and `refreshOpenCorrelated` (update-only, shared with the nightly path, RC-7); the live-snooze-safe resolve write (RC-6); `lib/business-os/insight/recount/recountOpenCards.ts` (gate, closure over open stories, one engine per recount RC-10, writes, stories on evidence RC-8); `insight_recount` action type with the OD-7 diary labels; `NEVER_QUIET_DIRS` gains `lib/business-os/insight/recount` and the recount route folder (RC-12); update `BUSINESS_OS_INSIGHTS_MODULE.md` (module map, pipeline, hazards, OD-1 change history) | Full flow; nothing calls it yet. ENV-F0 at kickoff |
| **F-3** Trigger | `fix/advisor-recount-trigger` | Dedicated `POST /api/business-os/insights/recount` per `new-api-route` (Q-SA1: strict empty body, Pino + correlationId, audit waiver in the header); `useInsights` single-flight trigger on load / focus / `business-os:records-changed`; dispatch that event from the CRM drawer, kanban and task UI; `insight.counted.checking` after one second of a running recount; a closed card leaves silently (OD-4). Merges only after 20261155 and 20261156 are applied ([Environment changes](#environment-changes)) | Full flow; owner tests on localhost against the reported account |
| **F-4** Widen | later | More detectors' `recountInputs`; retire `recheckInsightsForEntity` into the recount; My Day. **Money cards only after the partition, `coverage` bands and `learned.againstYourNormal.now` are recomputed over the open set** (Q-SA5 condition, INV-5). FU-1 to FU-5 moved to F-2a (RR-3) | Per detector family |

> **SA adjustment 2026-12-10:** F-2 is split into F-2a (OD-1 plus FU-1 to FU-4, no migration) and F-2b (recount engine), and FU-1 to FU-4 leave F-4. See [SA Re-check, Adjusted slice plan](#adjusted-slice-plan-marked-by-sa); Dev folds it into this table (RR-3).

### 8.1 F-1 implementation (2026-12-10)

Written in the main workspace on `fix/one-chat-stack`, beside the other session's uncommitted chat-removal work and the Needs-you / Money fixes; nothing committed, no branch switched.

| File | Change |
|---|---|
| `components/business-os/insight/InsightAdvisorCard.tsx` | Imports `useBusinessTimezone` and the `lib/scheduling/businessTime` helpers; exports `countedAtLabel`, `CountedAtKey`, `CountedAtLabel`; adds `CountedAtLine`; renders it directly under the headline when the card is open (`!isResolved && !wasHandled`) and the row has a `detected_at`. Purely additive |
| `lib/business-os/translations/en.ts`, `he.ts`, `es.ts` | The five `insight.counted.*` keys, exactly as the [§4](#4-copy-for-owner-approval) table, beside `insight.nav.*` |
| `components/business-os/insight/__tests__/theCardSaysWhenItWasCounted.render.test.tsx` | New: render tests and the helper and copy checks (see [§9](#9-tests)) |

- Task list: ✅ helper; ✅ line under the title on open cards; ✅ five keys in three dictionaries; ✅ render tests; ✅ `components/business-os/insight/__tests__/` and `dictionariesStayInStep.guard` green.
- Deviation from §3.2, for SA: the helper lives in the card file, not `visible/countedAt.ts`, because the F-1 brief limited the files touched. Two-minute future-skew allowance added (§3.2).
- The two existing render tests that mock `LanguageContext` without `useBusinessTimezone` (`aFailedPressSaysSo`, `handledCardDoesNotContradictItself`) stay green unchanged: their rows carry no `detected_at`, so `CountedAtLine` never mounts.
- No `console.*` in any touched file; no em dash in the new copy.
- SA F-1 comment 1 (2026-12-10): the midnight-within-skew case is now tested (00:00:30 local read at 23:59:30 the day before gives `today_morning` at `00:00`).

### 8.2 F-2a implementation (2026-12-10)

Written in the main workspace on `fix/one-chat-stack`, beside the other session's uncommitted chat-removal work and the coordinator's Needs-you / Money fixes, none of which it touches; nothing committed, no branch switched. RM moves it to `fix/advisor-handled-not-counted`. No migration, no environment change, no LLM change.

**Before and after, per detector (all from the next nightly run, platform-wide):**

| Detector / surface | Before | After |
|---|---|---|
| `conv_no_next_step` (OD-1) | Counted anyone not in a terminal stage with no future booking or open task, **clients included** | Clients excluded too; next step read through the shared helper (same reads) |
| `crm_cold_leads` (FU-2) | Lead / prospect with no activity in 7 days | ...and no future booking and no open task |
| `conv_pipeline_stuck` (FU-3) | Not client / terminal, in the stage 14+ days, no activity since | ...and no future booking and no open task |
| `conv_followup_overdue` (OD-8) | Every overdue open task | Tasks on **lost / archived** contacts dropped; active client, past client and contact-less tasks still counted |
| `sales_stalled` (OD-9 to OD-11) | Form enquiries older than 48 h, answered only by a booking link, its chase or a booking, any age, any stage | Answered by an email, call, meeting or quote after arrival (or a booking); client / lost / archived contacts dropped; only enquiries 48 h to 14 days old |
| Needs-you `enquiry_unanswered` (FU-5, OD-9, OD-10) | Answered only by a booking link, its chase or a booking; any stage | The same shared "answered"; client / lost / archived contacts dropped |
| `ageOutEnquiries` (OD-9, OD-10) | Recorded as ignored unless a booking link, chase or booking | The same verdicts as the card, so a person moved to a client stage, or called, is not recorded as ignored |
| Outcome loop (RR-2) | Would compare a v1 stored figure with a v2 re-run | `unmeasurable` across a version change, both fallbacks, acted and dismissed |

**Files:**

| File | Change |
|---|---|
| `lib/business-os/leads/enquiryAnswered.ts` | New, import-free: `ENQUIRY_ANSWER_ACTIVITIES`, `ENQUIRY_ARRIVAL_ACTIVITIES`, `ENQUIRY_CLOSED_STAGE_TYPES`, `ENQUIRY_WINDOW_DAYS`, `answeredEnquiryIds`, `enquiryClosedByStage` |
| `lib/business-os/insight/detectors/nextStep.ts` | New: `contactsWithANextStep` (RR-6) |
| `lib/business-os/insight/detectors/definitionVersions.ts` | New: versions map and readers (RR-2) |
| `lib/business-os/insight/detectors/types.ts` | `definitionVersion?` on `DetectorDefinition` |
| `lib/business-os/insight/detectors/catalog/BaseDetector.ts` | Stamps `definition_version` for a detector that declares one |
| `lib/business-os/insight/detectors/catalog/ConvNoNextStepDetector.ts`, `CrmColdLeadsDetector.ts`, `ConvPipelineStuckDetector.ts`, `ConvFollowupOverdueDetector.ts`, `SalesStalledDetector.ts` | The narrowing, version 2, header |
| `lib/business-os/insight/outcome/MeasurementRepository.ts`, `MeasurementService.ts` | `DueInsight.definitionVersion`; the guard before both fallbacks |
| `lib/business-os/gaps/definitions.ts` | `ANSWERED_ACTIVITIES` / `ENQUIRY_UNANSWERED_DAYS` alias the shared ones; the gap reads `stage`, answer dates and closed stage keys |
| `lib/business-os/reactions/ageOutEnquiries.ts` | Same verdicts as the gap |
| `lib/repositories/CRMContactRepository.ts` | `listEnquiriesCreatedBetween` also returns `stage` |
| `lib/repositories/CRMActivityRepository.ts` | New `answerActivitiesFor` (type and date); `contactIdsWithActivities` kept, now unused |
| `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md` | Change history line |
| Tests | Four new files and one updated (see [§9](#9-tests)) |
| SA F-2a code review comments (2026-12-10, before QA) | (1) Medium: `ageOutEnquiries.ts` treats an answers read that fills its page (`ANSWER_ACTIVITIES_PAGE`, exported from `CRMActivityRepository.ts`) as could-not-tell: logged at `warn`, `failed += 1`, nothing recorded; test in `ageOutEnquiries.test.ts`. (2) Low: `contactIdsWithActivities` comment says it has no caller since F-2a and points to `answerActivitiesFor`. (3) Low: `answeredOrBooked` in `gaps/definitions.ts` logs `replied.error` / `booked.error` at `warn`, as `enquiryClosedStageKeys` does; test in `enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` |

Notes for SA's code review:
- `sales_stalled` now takes its sources from `ENQUIRY_FORM_SOURCES` (same two values; no behaviour change). The email-enquiry tag drift SA noted is unchanged.
- The gap's two answer reads gained `.limit(1000)` (at most 50 contacts are asked about); a truncated read can only leave someone on the card.
- `GAP_MEASURABLE_DETECTORS` still pairs `conv_followup_overdue` with `enquiry_unanswered` (SA's "found while checking", pre-existing, not changed here); the RR-2 guard makes that pair unmeasurable across this change.

---

## 9. Tests

| Test | Slice | Asserts |
|---|---|---|
| `components/business-os/insight/__tests__/theCardSaysWhenItWasCounted.render.test.tsx` ✅ | F-1 | Renders the card: this morning (03:30 UTC reads 05:30 in Jerusalem winter), later today, yesterday, an older date; the line sits directly under the title; the business clock decides the day with the process zone set elsewhere (23:50 read at 00:30 in Jerusalem is yesterday; the same pair in New York is today); Hebrew RTL for all four forms; nothing drawn for a missing, unparseable or future stamp, nor on a resolved or acted card. Helper: "morning" ends at 12:00 business time, Jerusalem summer time, a New York DST day, the two-minute skew, an unknown zone, a Spanish date. Copy: the five keys read exactly as approved in all three dictionaries, same placeholders, no em dash |
| Existing `lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts` ✅ | F-1 | Key parity across en/he/es holds with the five new keys |
| `detectors/catalog/__tests__/handledIsNotCounted.test.ts` ✅ | F-2a | One file for the one decision (in place of the planned `convNoNextStepExcludesClients.test.ts`). Each detector still fires when nothing was handled, and: OD-1 a client-stage contact is not counted, terminal and next-step exclusions kept, version stamped; FU-2 a lead with a future booking or open task is not cold, a cancelled or past booking and a completed task are not next steps, quiet when all have one; FU-3 the same for stuck, clients still excluded; OD-8 tasks on lost / archived contacts dropped, active client, past client and no-contact tasks kept; OD-9 to OD-11 a call, email or quote answers, arrival rows never do, client / lost / archived close it, past client does not, older than 14 days and younger than 48 hours not counted |
| `detectors/__tests__/oneDefinitionOfANextStep.guard.test.ts` ✅ | F-2a | RR-6: the three next-step readers import `contactsWithANextStep` and keep no booking or task read of their own; the helper is the not-cancelled-from-now and `$semantic` open rule. RR-2: each of the five declares the version in `DETECTOR_DEFINITION_VERSIONS`, and the map names no other detector |
| `leads/__tests__/enquiryAnswered.test.ts` ✅ | F-2a | OD-9 each answer type after arrival counts, a booking at any time, undated counts, clock skew allowed, an answer from well before does not; every arrival type and owner-working types never count; the two lists never meet; arrival names match the repository constants; OD-10 / OD-11 constants; source guards that the gap, the age-out and `sales_stalled` all read the shared module and none keeps a literal list |
| `gaps/__tests__/enquiryUnansweredDropsWhatTheOwnerHandled.test.ts` ✅ | F-2a | FU-5 / OD-9 / OD-10 on the Needs-you gap itself: still shows the unanswered; clears on a call, email or quote and on a link or booking as before; asks only for answer types; drops client / lost / archived, keeps past client; an unreadable stage list drops nobody |
| `reactions/__tests__/ageOutEnquiries.test.ts` (updated) ✅ | F-2a | The age-out uses the same verdicts: answered by a call, email or quote, never by an arrival row; a client / lost / archived contact is not recorded as ignored; an unreadable stage list records nothing; the pins now read the shared constants |
| `outcome/__tests__/aDefinitionChangeIsNotCredited.test.ts` ✅ | F-2a | RR-2 each way: a stored figure with no stamp (v1) is `unmeasurable` and the detector is not re-run; the same for a dismissed card; the gap fallback is refused even with a reading taken at action; decided by the version on the row, not by `acted_at`; a v2-stamped row is measured as before; a detector whose definition never changed is measured with no stamp |
| `recount/__tests__/closure.test.ts` | F-2 | Pattern expansion is pure; an undeclared detector is never scoped; expansion only over patterns with an open, not live-snoozed story (Q-SA4) |
| `recount/__tests__/recountOpenCards.test.ts` | F-2 | fired → update only, never insert; quiet → resolve; dark/cooldown/threw → untouched; no open card → nothing written; story unmatched with every non-firing required member `quiet` → resolved; unmatched with a required member `dark` / `cooldown` / `threw` → left (RC-8); story absent → not created; story dismissed mid-recount → not re-created (RC-7); children refreshed before the story (RC-7); a card snoozed between scope read and write stays snoozed, card and story (RC-6); probe "nothing changed" → no detector run, no LLM call; two recounts for two users construct two engines and never share outcomes (RC-10); RPC error or missing function → `changed: 0`, no detector run (RC-4) |
| `recount/__tests__/processParametersMerge.test.ts` | F-2 | RC-9 both directions: `handled_by`, `learned`, `coverage`, `entity_partition` survive a refresh when present on the stored row; a key the detector stopped emitting (`stage_breakdown`, `avg_days_stuck`) does not survive |
| `recount/__tests__/probe.test.ts` | F-2 | Probes `gt(change_column, counted_from)` with `.eq('user_id', userId)` on every table; a null `counted_from` or no row means run; never probes `created_at` (RC-3, RC-13) |
| `recount/__tests__/lease.test.ts` | F-2 | Mocked RPC: second concurrent claim refused; min-gap refused; `finish` with a stale token changes nothing; `p_ok = false` does not advance `counted_from` (RC-2). True semantics on local Postgres (`supabase start`, per `durable-queue-drain` step 10) |
| `supabase/migrations/__tests__/insight-recount-state.migration.test.ts` | F-2 | RC-1: the claim's `WHERE` is `(lease_until IS NULL OR lease_until < now()) AND (last_started_at IS NULL OR …)`, with a failing fixture for the unparenthesised form; RC-2 token on `finish`; RC-4 `REVOKE ALL … FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE … TO service_role` on both functions, `SET search_path`; RC-5 both FKs; RLS on; single transaction; LF; paste-safe (no `into` in prose) |
| `recountInputsMatchReads.guard.test.ts` | F-2 | Each declared input is an entity the detector file reads, and has a change column that moves on edit (RC-13a) |
| Existing `learn/__tests__/quietIsDisplayOnly.guard.test.ts` | F-2 | `NEVER_QUIET_DIRS` gains `lib/business-os/insight/recount` and `app/api/business-os/insights/recount` (RC-12), so "stays green" is no longer vacuous |
| Existing `insight-llm-attribution` suite | F-2 | A recount case: `area: 'insights'`, call names `insight_content` / `correlated_insight`, account from the session, one group per recount |
| Existing cleanup and purge suites (`testAccountCleanupSql`, `businessOwnedTables`, `exportClassification`, classification baseline) | F-2 | The new table registered and counted, the generated 20261156 pinned (RC-5) |
| Route integration test | F-3 | Happy path; 401 without a session; 400 for any body key, `user_id` / `insightId` included, with the repository never called (Q-SA1, tenant isolation) |
| QA manual (critical path) | F-3 | Move one lead to a client stage on the reported account; return to the dashboard; the stuck and no-next-step counts drop within seconds, the story's count and impact follow, the line reads "Counted today at HH:mm" / "נכון להיום, HH:mm"; move the last qualifying lead and the card leaves silently; the recount's AI action appears as charged |

All unit tests mock Supabase (`tests/jest-no-network.ts`); none reach the network.

---

## 10. Migration

**Numbers, checked 2026-12-10:** the highest number in `supabase/migrations/` and on `origin/main` is `20261154`; `20261151` is claimed by `RETIRED_CLAUDE_MODELS_WORKPLAN.md` (held, on no branch). No remote branch, no `supabase/held/` file and no other doc uses `20261155` or `20261156`. So: **`20261155`** for the table and RPCs, **`20261156`** for the generated cleanup migration. F-2 kickoff re-checks both on `origin/main`, every remote branch, `supabase/held/` and the live `supabase_migrations.schema_migrations` (owed live check 4). Each file is `<number>_<slug>.sql`, one `BEGIN; … COMMIT;`, with a header naming timing, order guard, pre-check, checker and rollback.

**`20261155_insight_recount_lease.sql`.** Written in F-2, not applied until SA's code review and the user's diff approval; applied in the sitting described in [Environment changes](#environment-changes), before F-3 merges.

- **Table `public.insight_recount_state`** (server-only, operational):

| Column | Type | Rule |
|---|---|---|
| `user_id` | `uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE` | plus `insight_recount_state_business_fk` → `business_profiles(user_id) ON DELETE CASCADE NOT VALID` (RC-5; the `advisor_quiet_state` / 20261145 pairing) |
| `lease_until` | `timestamptz NULL` | NULL when no recount holds the lease |
| `lease_token` | `uuid NULL` | Minted by each successful claim (RC-2) |
| `last_started_at` | `timestamptz NULL` | Database clock, set by the claim |
| `counted_from` | `timestamptz NULL` | The `last_started_at` of the last **successful** run, set by `finish` when `p_ok` (RC-3). NULL means "never counted": run |
| `last_finished_at` | `timestamptz NULL` | Diagnostics only; never read as the probe's "since" (RC-3) |

- **RLS** enabled, **no policy**: no reader outside the server. `REVOKE ALL ON TABLE … FROM PUBLIC, anon, authenticated`; `GRANT ALL … TO service_role`. Advisor findings are captured privately at the apply (RR-7, ENV-F2).
- **RPC `claim_insight_recount(p_user uuid, p_lease_seconds int, p_min_gap_seconds int)` returns `TABLE(lease_token uuid, counted_from timestamptz)`, `LANGUAGE sql`** (RR-10: in PL/pgSQL the OUT names `lease_token` / `counted_from` would equal the column names, the classic ambiguity; `LANGUAGE sql` has no OUT variables in scope, and every column below is qualified by the alias `s` regardless). No row = not claimed. The local-Postgres lease test executes both functions:

```sql
INSERT INTO public.insight_recount_state AS s (user_id, lease_until, lease_token, last_started_at)
VALUES (p_user, now() + make_interval(secs => p_lease_seconds), gen_random_uuid(), now())
ON CONFLICT (user_id) DO UPDATE
   SET lease_until = EXCLUDED.lease_until,
       lease_token = EXCLUDED.lease_token,
       last_started_at = EXCLUDED.last_started_at
 WHERE (s.lease_until IS NULL OR s.lease_until < now())
   AND (s.last_started_at IS NULL OR s.last_started_at < now() - make_interval(secs => p_min_gap_seconds))
RETURNING s.lease_token, s.counted_from;
```

  The two conditions are each parenthesised (RC-1): the review's draft, `lease_until IS NULL OR lease_until < now() AND (…)`, parsed as `IS NULL OR (… AND …)` and skipped the min-gap whenever `finish` had cleared the lease. `counted_from` is not touched by the claim, so `RETURNING` hands back the value from the last successful run.
- **RPC `finish_insight_recount(p_user uuid, p_token uuid, p_ok boolean)` returns `boolean`, `LANGUAGE sql`** (whether the token matched, via `RETURNING true`, so no row means false):

```sql
UPDATE public.insight_recount_state
   SET lease_until = NULL,
       lease_token = NULL,
       last_finished_at = now(),
       counted_from = CASE WHEN p_ok THEN last_started_at ELSE counted_from END
 WHERE user_id = p_user AND lease_token = p_token
RETURNING true;
```

  Acts only on its own token (RC-2), so a run that outlived its lease cannot clear the next run's lease; `p_ok = false` releases the lease without advancing `counted_from`.
- Both functions: `SECURITY DEFINER`, `SET search_path = public`, `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role` (RC-4; 20261001 and 20261004 are the precedent). In code, an RPC error or a missing function means no recount (§5.2).
- **Companions (RC-5), all in the F-2 PR, following `advisor_quiet_state` (20261152 / 20261153):**

| Where | Entry |
|---|---|
| `scripts/precheck-insight-recount-state.sql` | Table and both functions absent; `auth.users`, `public.business_profiles` present; `business_profiles.user_id` unique (the FK target) |
| `scripts/check-insight-recount-state-migration.sql` | Table and columns with types and nullability; PK; both FKs with `ON DELETE`; RLS enabled, zero policies; no grant to `anon` / `authenticated` on the table; both functions present, `SECURITY DEFINER`, `search_path` set, `EXECUTE` held by `service_role` only (no `PUBLIC`, `anon`, `authenticated`). Rows FAIL before the apply (proved first) |
| `supabase/SQL Scripts/20261155_insight_recount_lease_rollback.sql` | Drop both functions, drop the table. No business content: losing the rows only means the next recount runs (fail toward counting) |
| `lib/business-os/purge/descriptors.ts` | `insight_recount_state`, `level: 'reset'`, `area: 'insights'`, `scope: { kind: 'user_id' }`, `order: ORDER.LEAF`, `export: exclude(…)`, reason: operational lease, no business content |
| `lib/business-os/businessOwnedTables.ts`, `supabase/migrations/20260916_business_data_ownership.sql` (`business_owned` array, text-only, never re-applied), `exportClassification.test.ts`, `classification-baseline.json` | The table name, counts updated with a dated comment |
| `scripts/generate-test-account-cleanup-sql.ts` | FK review row `['insight_recount_state', 'insight_recount_state_business_fk', 'user_id']` (and the `auth.users` FK); `FUNCTION_MIGRATION` bumped to `20261156_operator_test_account_cleanup_insight_recount_state`, chained on 20261153; new purpose and rollback-consequence text; regenerated outputs (`scripts/test-account-cleanup-check.sql`, `scripts/test-account-cleanup-delete.sql`, the migration, its rollback `supabase/SQL Scripts/20261156_operator_test_account_cleanup_insight_recount_state_rollback.sql`, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts` with the new stamp) |
| `scripts/precheck-test-account-cleanup-insight-recount-state.sql`, `scripts/check-test-account-cleanup-insight-recount-state-migration.sql` | Pre-check: the 20261153 stamp `49ea0b3534cde1b2` live and the 20261155 table present. Checker: the new stamp, the table in step A, both FKs in the review; FAIL before the apply |
| `supabase/migrations/__tests__/insight-recount-state.migration.test.ts` | See [§9](#9-tests) |

No change to `insights`.

---

## Environment changes

Every step follows `env-change-protocol` (tier, placement against merge and deploy, a probe that can fail, a record) and the `supabase-ops` timing rules, in the shape of the Phase B workplan's §13. F-1 has none: it is UI only, reads a column the client already receives, and needs no flag.

| # | Slice | Step | Tier | When | Probe |
|---|---|---|---|---|---|
| ENV-F0 | F-2 kickoff | **Read-only live checks** (SA owed checks 1 to 4): `crm_contacts`, `crm_tasks`, `scheduling_bookings` have `updated_at` **and** a live `BEFORE UPDATE` trigger moving it; whether `crm_pipeline_stages` has any change column (RC-13a decides the declarations); `crm_activities.created_at` (the change column for activities, which also holds the booking-link sends `sales_stalled` reads: RR-1, there is no separate send table); `20261155` and `20261156` absent from `supabase_migrations.schema_migrations`. `npm run schema:check` and the `business-os-schema-check` skill, reads only | read | before F-2 code is written | each check names the catalog row it read; a missing trigger fails the declaration for that table |
| ENV-F1 | F-2 | **Step 0 (read-only):** run the 20261156 pre-check before anything is pasted. Row 1 must be `ok`: the 20261153 stamp `49ea0b3534cde1b2` is the live `operator_test_account_cleanup` version (Phase B ENV-B1 / ENV-B2 applied). **If row 1 fails, stop and apply nothing**: Phase B's ENV-B1 / ENV-B2 are owed first, and the generator must chain on whatever is live. Rows naming the 20261155 table read FAIL at this point | read | the start of the apply sitting | step 0 row 1 |
| ENV-F2 | F-2 | **Apply 20261155.** Before-state: `scripts/precheck-insight-recount-state.sql` all `ok`; `scripts/check-insight-recount-state-migration.sql` rows FAIL (proved first, so the checker can fail). The user pastes; the checker reads all `ok`. Advisors (security **and** performance) are captured before and after **in the private record**; the tracked Evidence reads only "no new advisor finding on objects this migration touched, other than the informational finding SA pre-accepted for a server-only table with no policy (detail in the private record)" (RR-7). **Timing:** additive, and the deployed code fails closed without it (RC-4), so it could go any time; but from this paste until ENV-F3 every path that calls the cleanup function refuses on the new table's FK review (fails closed, deletes nothing): the admin Danger Zone check and delete, admin delete and anonymise, and self-service account deletion. So **apply only when the F-2 merge is next, in one sitting with the merge, the deploy reaching Ready and ENV-F3** | production, user-executes the paste | after SA code review of F-2b and the user's diff approval, with the merge next; always before F-3 merges. **SA timing ruling (re-check 2026-12-10):** the `supabase-ops` §4 timing test does not pass cleanly here (the deployed cleanup function refuses from this paste until 20261156, and the F-2b build pins the 20261156 stamp); this is the accepted 20261152 / 20261153 shape, not an expand / contract split: fail-closed, admin and self-service deletion only, bounded to one sitting (paste 20261155, merge, Ready, paste 20261156). If the sitting cannot finish, roll back 20261155 in the same sitting | the checker |
| ENV-F3 | F-2 | **Apply the generated 20261156** (the cleanup function regenerated for the new table); this closes the ENV-F2 window. Until the build pinning the new stamp is live, the same paths refuse on the stamp instead, which is why it waits for Ready | production, user-executes | right after the F-2 deploy is Ready, **in the same sitting** as ENV-F2 and the merge | its checker, every row `ok` (stamp row last); the admin Danger Zone version check passes |
| ENV-F4 | F-3 | **Precondition (RR-9):** the test account has an open `conv_pipeline_stuck` card, and the lead to be moved has no future booking and no open task (otherwise F-2a already excludes it). Without that card the step is recorded as **not run**, never passed. The before-state is taken in the same sitting, because F-2a changes the nightly counts. Confirm the recount on the designated test account (never the chat eval account) after the F-3 deploy is Ready: before, move one lead to a client stage and read the open `conv_pipeline_stuck` card's `affected_count` and `detected_at`; return to the dashboard; after, the route answered `changed > 0`, the count dropped, `detected_at` moved, and one `insight_recount` AI action is recorded as charged. A second focus within 10 s answers `busy` or `changed: 0` | production, read and one owner action | after the F-3 deploy is Ready | the row's `detected_at` must move; the probe fails if it does not |

**Rollback.** In reverse order, in one sitting: (1) `supabase/SQL Scripts/20261156_operator_test_account_cleanup_insight_recount_state_rollback.sql` restores 20261153's function; its pre-check then reads the 20261153 stamp again. (2) Only after (1): `supabase/SQL Scripts/20261155_insight_recount_lease_rollback.sql` drops both functions and the table, and the 20261155 checker reads FAIL again. Rolling back (2) before (1) would leave the cleanup function's FK review naming a table that no longer exists. **These rollbacks are for a faulty migration, and they do need a code revert (RR-8):** after (1) the deployed F-2b build still pins the 20261156 stamp, so the cleanup paths (admin Danger Zone check and delete, admin delete and anonymise, self-service account deletion) refuse until the stamp-pin revert deploys; after (2) the purge descriptor names a table that no longer exists, so the insights-area purge errors until that same revert deploys. The recount itself fails closed with the functions gone (RC-4). **The off switch for a misbehaving recount is not a rollback:** revert F-3's trigger, which leaves the tables and the cleanup function in place. No business data is lost either way: the table holds leases and timestamps only.

**Record.** Each step's before and after output, the date and who pasted it, go in this section when it runs, and `20261155` / `20261156` move to `APPLIED` in `scripts/__tests__/testAccountCleanupSql.test.ts` with the date.

---

## 11. What must not change

- **Advisor quieting stays display-only.** The recount must not import `AdvisorQuietStateRepository`, `learnQuiet` or `quietFilter`; a quiet type keeps being recounted like any other. The existing guard pins it.
- **No detector is deleted, disabled or skipped** to make a card go away; a card closes only because its detector looked and found nothing.
- **Needs-you is unaffected.** It is built live from the gaps registry, not from `insights`; the recount writes no Needs-you state and no held send.
- **Silence is not resolution.** `dark`, `cooldown` and `threw` never close a card in a recount.
- **The nightly run stays the only creator** of cards, stories, rankings, partitions and the health summary.
- **Snoozes and statuses are kept.** A live snooze is out of scope; a refresh never changes `status`.
- **No currency summing, no hardcoded symbol** in anything the recount narrates (skill rule 5); narration goes through the existing localized paths.

---

## 12. Risks

| # | Risk | Mitigation |
|---|---|---|
| R-1 | F-2a changes nightly counts platform-wide, not only on recount: `conv_no_next_step` (clients), `crm_cold_leads` and `conv_pipeline_stuck` (people with a next step), `conv_followup_overdue` (lost / archived contacts), `sales_stalled` and the Needs-you enquiry row (answered by call, email, meeting or quote; closed stages; 14 days). Cards drop or close at the next 03:30 run. **And the "Your Sales Pipeline is Stalling" story fires less often:** FU-2 and FU-3 narrow **both required members** of `pipeline_stall` (`minMatches` 2 of the two required), so from the next nightly run it can close as soon as either is `quiet` (on recount, only under RC-8's evidence rule). That is OD-6 working as intended | Intended (OD-1, OD-6, OD-8 to OD-11); said in the F-2a PR note and the module doc's change history; the outcome loop is guarded by RR-2 (R-10). Story rows carry no `metric_key`, so the outcome loop does not measure them |
| R-2 | Recount latency: serial narrations (1 to 3 s each) make a recount take 3 to 10 s | Dashboard never waits on it; "Checking for changes" only past 1 s; narrations only for moved figures |
| R-3 | `process_parameters` from the night (`entity_partition` counts, `learned` dedupe, `coverage` bands) go slightly stale after a refresh | The RC-9 merge carries exactly the four cron-attached keys; the night recomputes them. Q-SA5: the night's partition is kept in F-2 (the F-2 contact cards carry an opportunity figure, so the fold rule rarely applies); **money cards are not recounted in F-4 until the partition, `coverage` and `learned.againstYourNormal.now` are recomputed over the open set** (INV-5) |
| R-4 | Without `buildBusinessState`, a detector that prefers the state reads for itself and may differ from the night in edge cases | None of the four in-scope detectors take the state; revisit in F-4 |
| R-5 | Probe misses hard deletes, changes to tables not declared, and (if RC-13a drops it) a stage-type edit | Declared inputs reviewed per detector and pinned by the guard; the nightly run remains the backstop |
| R-6 | DB load from focus events | Probe is a few `limit 1` reads; the min-gap and lease cap detector runs per user |
| R-7 | Charged narrations the owner did not knowingly ask for | Owner accepted (OD-3); the probe and min-gap keep calls to moved figures only |
| R-8 | `InsightAdvisorCard.tsx` is about 4,000 lines; F-1 must stay a surgical addition | Done as one exported helper, one small line component and one render site, purely additive; one new test file |
| R-9 | **Clock-driven changes are invisible to the probe (RC-13b).** The probe only sees rows that were written. A card can change with no write at all: the 3-day grace ending, the 45-day activity lookback moving, a booking passing into the past, a contact crossing the stuck threshold. A recount then answers `changed: 0` and the card keeps the night's figure | The nightly run is the backstop for every clock-driven change; "counted at" keeps the card honest about when it was counted. Not fixed by a time-based recount in F-2 (that would re-run detectors on every focus, which option (b-) rejected) |
| R-10 | F-2a corrupts the outcome loop: an acted or dismissed card counted under the old definition is credited with a fall the owner did not earn (RC-11, RR-2) | `definition_version` stamped on each finding; a stored version different from the current one makes both fallbacks `unmeasurable`, for all five detectors; pinned each way by `aDefinitionChangeIsNotCredited.test.ts`. Cost: open cards of those five measure as `unmeasurable` until re-counted under version 2 |
| R-11 | Between the 20261155 paste and the 20261156 paste, every cleanup-function path (admin Danger Zone check and delete, admin delete and anonymise, self-service account deletion) refuses | Fails closed (deletes nothing); one sitting with the merge and Ready ([Environment changes](#environment-changes), ENV-F2 / ENV-F3) |
| R-12 | The shared "answered" now counts any logged `email` or `call` activity after the enquiry. A `call` or `email` the owner logs by hand is assumed outward (the CRM has no direction field), so an inbound call logged as a `call` clears the enquiry | **Closed by OD-12 (2026-12-10):** any logged call answers an enquiry, incoming or outgoing; no direction is needed. Every code path that writes `email` is outbound (SA F-2a review); an arrival row can never clear it |

---

## 13. Open questions

**Owner decisions (2026-12-10)**

| # | Question | Decision |
|---|---|---|
| OD-1 (Q-O1) | Should a contact moved to a client stage stop counting in `conv_no_next_step`? | **Yes, drop them.** Exclude `client` stage types as `conv_pipeline_stuck` does. Detector change + test in F-2; the nightly count changes too (R-1) |
| OD-2 (Q-O2) | "After your changes" wording on a mid-day recount? | **No.** Mid-day reads "נכון להיום, {time}" / "Counted today at {time}". `recounted` key dropped, no marker on the row |
| OD-3 (Q-O3) | Charge the recount's AI narration? | **Charge the business**, same as the nightly `insight_run` (`isCharged: true`). Keep the narration on a moved figure |
| OD-4 (Q-O4) | Note when a recount closes a card? | **No.** It disappears silently |
| OD-5 (Q-O5) | Copy in [§4](#4-copy-for-owner-approval) | **Approved**, with Hebrew `today_morning` corrected to "נכון לבוקר, {time}". Spanish "a las" approved as is |
| OD-6 | General rule | **"When an issue creates a Needs-you card or an advisor card and the user fixed it, it shall not alert him again."** The governing principle for this workplan and for every detector change that follows it. It confirms OD-1, and the owner accepts SA's side-effect note (the nightly count changes platform-wide, R-1, guarded by RC-11). Detectors in F-2 scope that still count something the owner has visibly handled are listed below as follow-ups, not implemented here |
| OD-7 | Diary labels for the `insight_recount` AI action (Q-SA2) | **Approved:** en "Recounted your advisor cards", he "ספירה מחדש של כרטיסי היועץ", es "Recuento de las tarjetas del asesor" |
| OD-8 (FU-4, RR-5) | Does a task on a contact moved to a client stage stop counting as an overdue follow-up? | **No.** An overdue task on an ACTIVE client still counts (the task is not done). `conv_followup_overdue` excludes **lost and archived** contacts only; `past_client` stays counted |
| OD-9 (FU-1, RR-4) | What counts as "answered" for an enquiry? | Any of these, **after it arrived**: an email sent to the person, a call logged, a meeting booked, a quote sent. **One shared definition** for `sales_stalled`, the Needs-you gap `enquiry_unanswered` and `ageOutEnquiries`, changed together (SA). Arrival rows (`enquiry_received`, `lead_alert_sent`, `contact_created`) never count. The mapping to activity types and tables is in [§7](#7-scope-detectors-first-the-rest-later) |
| OD-10 (FU-5) | Does the Needs-you unanswered-enquiry row drop a contact moved to a client, lost or archived stage? | **Yes**, and the same rule applies to `sales_stalled` and the age-out (a closed person is not recorded as ignored). `past_client` stays |
| OD-11 | Should `sales_stalled` age out like Needs-you? | **Yes.** An unanswered enquiry older than 14 days stops counting on both |
| OD-12 (R-12) | Does an inbound call logged as a `call` answer an enquiry? | **Yes.** Any logged call counts as answering an enquiry, incoming or outgoing; no call direction is needed. Closes R-12; no code change |

**The OD-6 list, moved into F-2a (RR-3), with the owner's answers.** Originally read from each detector's file on 2026-12-10 as follow-ups; the SA re-check moved FU-1 to FU-4 into F-2a and the owner answered OD-8 to OD-11 the same day, adding FU-5. Each has a test, a header update, a definition-version entry (RR-2) and a line in the module doc. The "still counts" column is the **before**; [§8.2](#82-f-2a-implementation-2026-12-10) has the after.

| # | Detector | What it still counts that the owner has visibly handled |
|---|---|---|
| FU-1 | `sales_stalled` | Web-form enquiries with no booking-link send and no booking, whatever their stage and whatever else was logged. An enquiry the owner answered by call or email (logged as another activity type), moved to a client stage, or closed as lost or archived is still counted as stalled |
| FU-2 | `crm_cold_leads` | Leads and prospects with no activity in the cold window. A lead with a future booking or an open task, a visible next step the owner set, is still counted as cold |
| FU-3 | `conv_pipeline_stuck` | Excludes client and terminal stages and contacts with recent activity, but not a contact with a future booking or an open task. A contact the owner has booked is still "stuck" until the meeting leaves an activity |
| FU-4 | `conv_followup_overdue` | Every overdue open task, whatever the contact's stage. Tasks on a contact the owner closed as lost or archived, or turned into a client, still count (completing, cancelling or re-dating the task does clear it). OD-8: only lost / archived are excluded |
| FU-5 | Needs-you gap `enquiry_unanswered` (and its age-out) | Contacts moved to a client, lost or archived stage stay on the row (SA found it outside this workplan); answered only by a booking link, its chase, or a booking |

Not applicable: `sales_reply_slow` and `conv_stage_dropoff` measure a rate over a past window; there is no per-item state the owner can mark as handled. `conv_no_next_step` after OD-1 excludes future bookings, open tasks, client and terminal stages.

**For SA** (all seven answered in the [SA Rulings](#rulings) on 2026-12-10 and folded into §5, §7 and §10; kept here for the record)

| # | Question | Dev default |
|---|---|---|
| Q-SA1 | New `recount` action on the existing `POST /api/business-os/insights`, or a dedicated `/api/business-os/insights/recount` route? | Dedicated route (keeps the press actions' 409/quiet logic untouched) |
| Q-SA2 | New AI action type `insight_recount` or `insight_run` with `trigger: 'user'`? | New type, own diary labels |
| Q-SA3 | Should the nightly cron also take the per-user lease? | Yes, log-and-proceed on a failed claim, never skip a business |
| Q-SA4 | Story closure members without `recountInputs`: declare them all in F-2, or let the closure carry their last stored detection? | Declare all seven `pipeline_stall` members in F-2 |
| Q-SA5 | Recompute `entity_partition` over the open set on recount, or keep the night's? | Keep the night's |
| Q-SA6 | Is a new migration for the lease acceptable, versus accepting rare duplicate narrations with only a client single-flight? | Migration 20261155 |
| Q-SA7 | `DetectorEngine.runForUser` gaining an `only` filter is a new parameter on a hot path; acceptable, or a separate method? | Optional third parameter, default unchanged |

---

## SA Review Notes

### SA Workplan Review

**Reviewed by SA — 2026-12-10**
**Status:** ✅ Approved with conditions. **F-1 may start now.** F-2 and F-3 start only after Dev folds RC-1 to RC-13 into §5, §9 and §10, and DO adds the `## Environment changes` section. SA then re-checks only those sections; this is not a second full review.

Code claims checked against the tree (branch `fix/one-chat-stack`, 2026-12-09). They hold: `create` update branch and `restateIfChanged` (figures moved, then narration, then `detected_at` on both paths); `createCorrelatedInsight` (re-narrates on severity, impact or contributor set; `affected_count` from `distinctSubjectsOf`); `resolveStaleInsights` and the cron's silence protection (`threw` no longer protects; composed ids protected only when correlation never ran); `resolveByIds` (filters `OPEN_STATUSES` on the write); `recheckInsightsForEntity` (single caller `PUT /api/crm/tasks/[id]`, `rerunForReading`, bypasses the vector gate); `trg_contact_events` (20261006c); `insight_run` declared `isCharged: true`; `AiTrigger`; `detected_at` already on `InsightData`; `useBusinessTimezone` and `businessDateKey` exist. All seven `pipeline_stall` members take `evaluate(userId)` only, so skipping `buildBusinessState` is safe (R-4). `correlate()` judges each pattern on its own (non-exclusive), so re-correlating a closure that holds a pattern's full member set gives the night's answer for that pattern. The cron's H5 budget (`maxDuration` 300, `RUN_BUDGET_MS` 240 s) is unaffected by F-1 to F-3 as ruled below.

#### Rulings

| # | Ruling |
|---|---|
| Q-SA1 | **Dedicated route** `POST /api/business-os/insights/recount`, built with the `new-api-route` skill. The existing POST requires an `insightId` and imports `learnQuiet`, `withoutQuiet` and `AdvisorQuietStateRepository`, so a recount there would live in a file that reads quiet state. Body: `z.object({}).strict()`, so any key (ids included) is a 400, not silently ignored; adjust the §9 route test to match. `runtime = 'nodejs'`, `maxDuration = 60`. No separate `AuditTrailService` entry: the `runAiAction` entry is the record when a figure moved, and the nightly sweep writes none for a closure. Write this waiver, with the reason, in the route header |
| Q-SA2 | **New type `insight_recount`**, following the `insight_hypothesis_run` precedent: `area: 'insights'`, `audience: 'owner'`, `isSetup: false`, `isCharged: true`. It reuses the catalogued calls `insight_content` and `correlated_insight`: no new call name, no new area, no new policy entry. The en/he/es diary labels are owner-facing copy that OD-5 did not cover, so they need owner approval (see below) |
| Q-SA3 | **No.** The cron stays untouched in F-2. "Log and proceed" guarantees nothing, adds a round-trip per business inside the H5 budget, and the only cost of overlap is one duplicate narration around 05:30 local. Revisit only if F-4 shows otherwise |
| Q-SA4 | **Declare all seven** (Dev default). Clarification: `recountInputs` decides what can **trigger** a recount, not what may run in the closure. The closure expands **only over patterns that have an open story card that is not on a live snooze**. Otherwise `crm_cold_leads` (also optional in `funnel_breakdown`) pulls in four more detectors for a story the recount may not write |
| Q-SA5 | **Keep the night's partition in F-2** (Dev default). The F-2 contact cards carry an opportunity figure, so the measured fold rule in `rollUp.cardThisBelongsInside` rarely applies. A resolved parent is already not folded into (`visibleDetectorIds`). **Condition on F-4:** money cards are not recounted until the partition is recomputed over the open set (INV-5: `figure_is_additive` is what stops an owner from adding up overlapping totals). The same goes for `coverage` bands and `learned.againstYourNormal.now`, which today applies only to `cashflow.ar_overdue_usd` and would quote the old figure |
| Q-SA6 | **Yes, migration 20261155 is approved**, with the SQL corrections in RC-1 to RC-5. A client single-flight alone gives no "since" on the database clock and does not cover two tabs |
| Q-SA7 | **Approved** as an options object, `runForUser(userId, state?, opts?: { only?: ReadonlySet<string> })`. The default path is unchanged. Outcomes and silences are recorded only for detectors inside `only`; detectors outside it are not marked `dark`. An id in `only` that is not registered is logged at `warn`. See RC-10 for instance scope |

#### Required changes

| # | Section | Change |
|---|---|---|
| RC-1 | §10 claim RPC | **Precedence bug.** `WHERE lease_until IS NULL OR lease_until < now() AND (min-gap)` parses as `IS NULL OR (… AND …)`. After `finish` clears the lease, the min-gap is skipped entirely. Write it as `(lease_until IS NULL OR lease_until < now()) AND (last_started_at IS NULL OR last_started_at < now() - make_interval(secs => p_min_gap_seconds))`. Add a migration test that pins it |
| RC-2 | §10 | **Lease token.** `claim` returns a `lease_token uuid`, and `finish_insight_recount(p_user, p_token, p_ok)` acts only `WHERE lease_token = p_token`. Without it, a run that outlives its lease clears the next run's lease. `p_ok = false` (any thrown error) releases the lease and does **not** advance the "since" mark |
| RC-3 | §5.2 step 3, §10 | **The "since" is wrong in both halves.** `last_finished_at` is later than the run's reads, so a change committed during a recount is never seen again. `detected_at` is set on the app clock after the reads, while `updated_at` is set on the database clock. Store `last_counted_from` (the successful run's `last_started_at`, set by `finish` when `p_ok`) and probe `gt(change_column, last_counted_from)`. No row, or a null value, means run (fail toward counting, as `mayRaiseAgain` does). Drop `detected_at` from the formula |
| RC-4 | §10 | `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon, authenticated` (functions are granted to PUBLIC by default, and anon and authenticated inherit that; 20261001 and 20261004 are the precedent). `GRANT EXECUTE … TO service_role`. In code, an RPC error or a missing function means **no recount** (`changed: 0`, logged): fail closed toward the nightly run, never run without a lease |
| RC-5 | §10, new section | **A new tenant table has companions.** Follow the `advisor_quiet_state` precedent (20261152 / 20261153): the `insight_recount_state_business_fk` to `business_profiles(user_id)` CASCADE pairing; the purge descriptor (`exclude`, reason given); a **generated** `operator_test_account_cleanup` migration (next number, via `scripts/generate-test-account-cleanup-sql.ts`, with its rollback); and a `supabase/migrations/__tests__/insight-recount-state.migration.test.ts`. Applying the migration is an environment change, so **DO adds `## Environment changes`** (`env-change-protocol`: tier, before-state, a probe that can fail, applied before F-3 merges, rollback). SA reviews that section before F-2 merges |
| RC-6 | §5.4, §5.6 | **A snooze pressed during a recount gets resolved.** `OPEN_STATUSES` includes `snoozed`, so the `resolveByIds` write filter does not protect a card snoozed between the scope read and the write. §5.6 says it does only for dismiss. The recount's resolve write (card and story) must exclude live snoozes on the write itself: `new`/`viewed`, or `snoozed` with `snoozed_until <= now()`. Add a test |
| RC-7 | §5.4 Stories | **Update-only story write.** Calling `createCorrelatedInsight` inserts when no open story is found, for example when the story was dismissed mid-recount. That breaks "never creates". Extract its update branch as `refreshOpenCorrelated` (update-only, status-filtered, as with `refreshOpen`) and have the nightly path call the same body. Order: refresh children first, then the story, because `distinctSubjectsOf` reads the stored children. Contributors = member cards that fired and are open |
| RC-8 | §5.4 Stories | **Resolve a story only on evidence.** An unmatched pattern resolves its story only when every required member that did not fire was `quiet` in this recount. If any required member was `dark`, `cooldown` or `threw`, leave the story for the night. This is stricter than the night, as the recount already is for `threw` |
| RC-9 | §5.4, §9 | **Define the merge exactly:** `{ ...fresh detector processParameters, handled_by, learned, coverage, entity_partition (each carried from the stored row only if present) }`. Not `{ ...stored, ...fresh }`: a key the detector stopped emitting (`stage_breakdown`, `avg_days_stuck`, read by `LiveDashboard` per H18) would survive stale. The §9 test asserts both directions |
| RC-10 | §5.3 | **One engine per recount.** `DetectorEngine` keeps `lastSilences`, `lastOutcomes` and `lastEvaluatedCount` on the instance, and each detector keeps a cooldown-skip flag. `getCorrelationEngine()` is a process-wide singleton with mutable `setLocale`. Two owners recounting on one warm instance would read each other's outcomes. Construct `new DetectorEngine(supabaseServer)` and `new InsightCorrelationEngine()` per recount, and never share them at module level. The cron is unchanged |
| RC-11 | §7, §9, R-1 | **OD-1 corrupts the outcome loop unless guarded.** `MeasurementService` measures by re-running the detector and compares the row's **stored** `affected_count` (old definition: clients counted) with the re-run (new definition: clients excluded). An acted `conv_no_next_step` card straddling the deploy is credited with a fall the owner did not earn, then stored and learned from. This is exactly the `definitionChanges.ts` case, but `comparableAcross` keys on `metricKey`, guards only the series path, and `conversion.pipeline_velocity` is shared with `conv_pipeline_stuck`. Add a **detector-keyed** definition-change date that the re-run path consults, so a straddling pair falls through to `unmeasurable`. Pin it with a test. Also update the detector's header ("people who have gone quiet for good"), the module doc and the F-2 PR note |
| RC-12 | §9 | **The quiet guard does not see the new code.** `quietIsDisplayOnly.guard.test.ts` scans fixed files and `NEVER_QUIET_DIRS`. `lib/business-os/insight/recount/` and the recount route folder are in neither, so the §9 row "stays green" is vacuous. Add both folders to `NEVER_QUIET_DIRS` in F-2. That file is modified in the uncommitted chat-removal work on this branch, so F-2 branches after that work lands |
| RC-13 | §5.2, §7, §12 | **Probe honesty.** (a) The `recountInputsMatchReads` guard also refuses a declared input that has no change column. Never probe `created_at` as a stand-in for edits. `crm_pipeline_stages` shows only `created_at` in its migrations; if the live table agrees, drop `pipeline_stages` from the declarations and record that a stage-type edit is seen at night. (b) Add **R-9**: clock-driven changes are invisible to the probe (the 3-day grace, the 45-day activity lookback, a booking passing into the past, a contact crossing the stuck threshold). The nightly run is the backstop, and "counted at" keeps the card honest. (c) The probe uses `.eq('user_id', userId)` on every table, through the new repository |

#### Tenant isolation, patterns, invariants

- **Tenant isolation: passes, given RC-4.** The route takes no ids, `userId` comes from `getUser()`, and every read and write carries `.eq('user_id', userId)`. The lease RPC is service-role only. None of the `tenant-isolation-guard` step 1 conditions applies (no caller-supplied id, no trigger fired by these writes, no `upsert` from caller data), so the scoped repository is sufficient. Add one route test that a body carrying `user_id` / `insightId` is a 400 and the repository is never called.
- **CLAUDE.md rule 7, new patterns: each has a precedent and is accepted by this review.** On-read AI charged to the owner (`getBriefing` with `trigger: 'user'`); a per-user claim RPC (`durable-queue-drain` step 2 shape, minus `SKIP LOCKED`, which a single-row `ON CONFLICT … WHERE` does not need); the window event (`business-os:automation-installed`). `recountInputs` is a new declaration on `DetectorDefinition`, justified by "declared, not hardcoded" and pinned by its guard.
- **Quieting stays display-only, and no detector is deleted, disabled or skipped.** Holds by design, and is pinned once RC-12 is in. OD-1 narrows what a detector counts; it does not remove the detector.
- **Cron and recount concurrency.** Accepted as last-writer-wins on equivalent figures. RC-6 and RC-7 close the two races that could change status or create a row.
- **`bos-llm-call-standards`.** One `runAiAction` per recount; `groupId = newBosGroupId()`, logged where minted; a separate fresh `runId` for `detection_run_id` (never the group, per the `InsightRunIds` comment); `accountId` from the session; settings resolved inside the repository's existing narrators. An action with no call writes no entry and no charge, so a recount that only closes cards costs nothing. The `insight-llm-attribution` suite gains a recount case (`area`, call name, account, group).

#### Owed live checks (no SQL tool in this session; run `npm run schema:check` and the `business-os-schema-check` skill at F-2 kickoff, reads only)

1. `crm_contacts.updated_at`, `crm_tasks.updated_at`, `scheduling_bookings.updated_at` exist, **and their `BEFORE UPDATE` triggers are live**: the migration files declare them, but a file is not evidence.
2. `crm_pipeline_stages`: is there any change column? (RC-13a)
3. `crm_activities.created_at`; and the booking-link send table `sales_stalled` reads, with its change column.
4. Migration number 20261155 is still free on the live database (`supabase_migrations.schema_migrations`), and the next free number for the generated cleanup migration.

#### Optimisation suggestions (non-blocking)

- A story card whose member cards are not open is never scoped. Consider scoping a story when any member of its pattern declares inputs. This is F-4 material.
- Run the probe through the `detectorRows` entity vocabulary, so a probe's table name cannot drift from what the detector reads.
- F-1: when `user_preferences.timezone` is NULL, the context falls back to the browser's zone. The line then shows a guessed hour. That is acceptable for a display line, but say so in the helper's header.
- Return `changed` as the number of cards written or closed, not a boolean, so the client refetch and the QA check can tell them apart.

### Approval
[x] Workplan approved with conditions: **F-1 proceeds now**; F-2/F-3 proceed after RC-1 to RC-13 are folded in and DO's environment section is reviewed

### SA Re-check

**Reviewed by SA — 2026-12-10** (re-check only: the folded RC-1 to RC-13 sections, `## Environment changes` against `supabase-ops` / `env-change-protocol`, F-1 code review, and the OD-6 scope move of FU-1 to FU-4)
**Status:** F-1 ✅ **Code Approved for QA.** F-2 🔄 **cleared to start with conditions**: it is split into F-2a (definitions) and F-2b (recount engine), see [Adjusted slice plan](#adjusted-slice-plan-marked-by-sa). F-2a starts once RR-2 to RR-6 are folded; F-2b once RR-1 and RR-7 to RR-10 are folded and ENV-F0 has run. All RR items are workplan edits; no further SA design round. SA verifies them in each slice's code review.

#### RC-1 to RC-13: folded correctly?

| # | Where folded | Verdict |
|---|---|---|
| RC-1 | §10 claim SQL, §9 migration test | ✅ Both conditions parenthesised; failing fixture for the unparenthesised form planned |
| RC-2 | §10 `finish`, §5.6 | ✅ Token minted per claim; `finish` acts only on its token; `p_ok = false` releases without advancing `counted_from` |
| RC-3 | §5.2 step 3, §10 | ✅ `counted_from` = last successful `last_started_at`, database clock; the claim does not touch it, so `RETURNING` hands back the previous run's value. `detected_at` and `last_finished_at` excluded |
| RC-4 | §5.2 step 1, §5.7, §10 | ✅ REVOKE from `PUBLIC, anon, authenticated`, GRANT to `service_role`, fail closed. See RR-10 for one SQL note |
| RC-5 | §10 companions, ENV-F1 to F3 | ✅ Both FKs, purge descriptor, ownership lists, generated 20261156 with rollback, pre-checks, checkers, text test |
| RC-6 | §5.4, §5.6, §9 | ✅ Live-snooze filter on the write, card and story |
| RC-7 | §5.4 Stories | ✅ `refreshOpenCorrelated` update-only, shared with the nightly path; children before story |
| RC-8 | §5.4 Stories, §9 | ✅ Resolve only when every non-firing required member was `quiet` |
| RC-9 | §5.4, §9 | ✅ Exact merge, both directions tested |
| RC-10 | §5.3, §9 | ✅ New engines per recount, nothing at module level |
| RC-11 | §7, §9, R-10 | 🔄 Folded, but the straddle test needs one correction and now covers five detectors: **RR-2** |
| RC-12 | §8 F-2, §9 | ✅ Both folders added to `NEVER_QUIET_DIRS`; F-2b branches after the chat-removal work lands |
| RC-13 | §5.2, §7, R-5, R-9 | ✅ (a) conditional `pipeline_stages`, (b) R-9, (c) repository probe. But §7's "Reads" column is wrong for three detectors, so the declarations would miss inputs: **RR-1** |

#### Environment changes: checked against `supabase-ops` and `env-change-protocol`

| Check | Verdict |
|---|---|
| Tiers | ✅ ENV-F0/F1 read; F2/F3 production, user pastes; F4 production read plus one owner action |
| One change per step, before-state | ✅ Pre-check all `ok`, checker proved `FAIL` first (supabase-ops step 2b), for both migrations |
| Probes can fail, target the changed project | ✅ Catalog checkers with a row count; the Danger Zone version check on the deployed surface; ENV-F4 needs `detected_at` to move. ENV-F4 needs a precondition: **RR-9** |
| Order against the deploy | ✅ with an SA ruling. The `supabase-ops` §4 timing test does not pass cleanly for 20261155: from its paste until 20261156 the **deployed** cleanup function refuses (test 1 fails), and the F-2b build pins the 20261156 stamp (test 2 fails for the cleanup paths). **SA rules:** this is the accepted `advisor_quiet_state` (20261152 / 20261153) shape, not an expand/contract split. The window is fail-closed (deletes nothing), admin and self-service deletion only, bounded to one sitting: paste 20261155 → merge → Ready → paste 20261156. If the sitting cannot finish, roll back 20261155 in the same sitting |
| Rollback | 🔄 The order is right, but "no code rollback is needed" is not true for the cleanup and purge paths: **RR-8** |
| Advisors and public-repo rule | 🔄 No IDs or refs, good. But §10 and ENV-F2 name an advisor lint and pre-accept it in tracked text, which `supabase-ops` §2 forbids in the record: **RR-7** |

#### F-1 code review

Diff read: `components/business-os/insight/InsightAdvisorCard.tsx` (+145, purely additive: imports, helper, `CountedAtLine`, one render site), the five keys in `lib/business-os/translations/{en,he,es}.ts` (match §4 exactly, no em dash), and `components/business-os/insight/__tests__/theCardSaysWhenItWasCounted.render.test.tsx`.

**Tests run 2026-12-10:** `npx jest components/business-os/insight/__tests__/ lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts`: **41 suites, 470 tests, all pass**, including the new F-1 suite. `npx jest --clearCache` run afterwards.

Standards: no `console.*` in any touched file; `lib/scheduling/businessTime.ts` has no imports, so it is safe in a `'use client'` file; days and hours on the business clock through `businessDateKey` / `businessClock` / `businessHhmm`; strings by key through `t()` with `{time}` / `{date}`; drawn only on open cards with a stamp; the `useBusinessTimezone` hook runs only inside `CountedAtLine`; the two older render tests stay green without mocking it.

| # | Where | Comment | Priority |
|---|---|---|---|
| 1 | `InsightAdvisorCard.tsx` `countedAtLabel`, the `reference = at > now ? at : now` line | The midnight-within-skew branch has no test. Add one case: Jerusalem stamp 00:00:30 local read at 23:59:30 local the previous day gives `today_morning`, not `date` | Low |
| 2 | `CountedAtLine` | The label is computed at render with `new Date()`. A card left on screen across 12:00 or midnight keeps the old wording until the next render. Accepted for a display line; F-3's refetch re-renders it | Low (no change) |

**Rulings on §8.1:**
- **Helper in the card file: accepted for F-1.** Moving it to `lib/business-os/insight/visible/countedAt.ts` is **required at the first consumer outside this `'use client'` file**, at the latest before the F-4 email briefing (server-side code cannot import from a `'use client'` module). Not forced in F-3: the `checking` line renders inside the card.
- **Two-minute future allowance: approved.** It is the right bound for client and server clock skew. A stamp further ahead is a data problem, and omitting the line is the honest answer. Comment 1 covers its one untested branch.

**Code Approved for QA: Yes** (comments 1 and 2 are non-blocking). QA's manual check: an open card at 375 px and desktop, en / he / es, title then line; a resolved or acted card shows no line.

#### OD-6 scope: FU-1 to FU-4 moved into F-2 (checked against the detector code)

| # | Detector, what it reads today | Feasible? | Measurement (RC-11) | Story membership |
|---|---|---|---|---|
| FU-1 | `sales_stalled` (`SalesStalledDetector.ts`): contacts with `source in (website_form, conversion_page)` older than 48 h; "answered" = activity `booking_link_sent` / `booking_link_chase` (a literal copy of `ANSWERED_ACTIVITIES` in `gaps/definitions.ts`) or any booking | **Stage part: yes.** Exclude `CLIENT_STAGE_TYPES` and terminal types, reading `pipeline_stages` through `detectorRows` as `ConvNoNextStepDetector` does. **"Answered by call or email": not as written** (RR-4) | `sales.stalled_enquiries`, its own key, measured by the re-run → needs its own definition entry | Optional in `pipeline_stall`: changes the contributor set and optional context only |
| FU-2 | `crm_cold_leads` (`CrmColdLeadsDetector.ts`): through `runBusinessQuery` (BizQL), contacts with stage `$semantic` lead / prospect, and activities in the last 7 days. It does **not** read stage events (§7 is wrong) | **Yes.** Add future-booking and open-task presence reads for the lead ids (BizQL `bookings` / `tasks`, as `conv_no_next_step` reads them) | `conversion.cold_leads_count`, own key, re-run on `affectedCount` (instance claim) → own entry | **Required** in `pipeline_stall` (min 2 of 2) and optional in `funnel_breakdown` |
| FU-3 | `conv_pipeline_stuck` (`ConvPipelineStuckDetector.ts`): contacts not in client or terminal stages (`getStageKeysByType`, direct client), entered stage over 14 days ago, and activities since then | **Yes.** Same two presence reads for the stuck ids | `conversion.pipeline_velocity`, **shared with `conv_no_next_step`** → its own detector-keyed entry. Both change in the same slice | **Required** in `pipeline_stall`. The read-time dedupe pair (`conv_pipeline_stuck` wins over `conv_no_next_step`) is unaffected |
| FU-4 | `conv_followup_overdue` (`ConvFollowupOverdueDetector.ts`): tasks not completed or cancelled with `due_date < now`; contacts read only for names | **Yes.** Read `stage` with the names it already reads, plus `pipeline_stages`. Tasks with no contact stay counted. **"client" needs the owner's confirmation** (RR-5) | `conversion.overdue_tasks`. Also on `GAP_MEASURABLE_DETECTORS`, paired with gap `enquiry_unanswered`. When `gapAtAction` is absent, that fallback's baseline is the stored `affected_count`, so the guard must sit before the gap fallback as well as before the re-run (RR-2) | Optional in `pipeline_stall` |

**Consequence the owner should know (add it to R-1):** FU-2 and FU-3 narrow **both required members** of `pipeline_stall` (`minMatches: 2` of the two required). From the next nightly run, platform-wide, the "Your Sales Pipeline is Stalling" story fires less often, and on the reported account it can close as soon as either required member is `quiet` (on recount, only under RC-8's evidence rule). That is OD-6 working as intended. Story rows carry no `metric_key`, so the outcome loop does not measure them and they need no RC-11 entry.

**Found while checking, outside this workplan (for TL, not blocking):**
- OD-6 names Needs-you cards too. The Needs-you gap `enquiry_unanswered` does not exclude contacts moved to a client, lost or archived stage either. It is out of scope by §11, but it is the same rule; a candidate FU-5 for the owner.
- `sales_stalled` has no age limit, while `enquiry_unanswered` ages out at `ENQUIRY_UNANSWERED_DAYS` (14) and records the age-out. An enquiry that has aged out of Needs-you stays "stalled" on the advisor for ever. Owner question.
- `GAP_MEASURABLE_DETECTORS` pairs `conv_followup_overdue` (overdue tasks) with `enquiry_unanswered` (unanswered enquiries). Its own header says an entry must count "the rows their gap counts". This looks like the population error the module was written to prevent. It is pre-existing; check the intent in `10265932` before fixing.
- `sales_stalled`'s enquiry sources differ from `ENQUIRY_CONTACT_FILTER` (form sources plus the email-enquiry tag). Pre-existing drift; optimisation.

#### Required changes (re-check)

| # | Section | Change |
|---|---|---|
| RR-1 | §7 table, §5.3, ENV-F0 | **Correct the reads, and the declarations that follow from them.** `crm_cold_leads` reads contacts (BizQL `$semantic` stage, resolved through `crm_pipeline_stages`) and **activities**, not "stage events". `conv_pipeline_stuck` also reads **activities**. `sales_stalled`'s "booking-link sends" are `crm_activities` rows, not a separate table, so ENV-F0's "send table" item becomes `crm_activities`. After F-2a the declarations are: `conv_no_next_step`, `conv_pipeline_stuck` and `crm_cold_leads`: contacts, pipeline_stages\*, activities, bookings, tasks. `sales_stalled`: contacts, pipeline_stages\*, activities, bookings. `conv_followup_overdue`: tasks, contacts, pipeline_stages\*. `recountInputsMatchReads` must recognise all three read styles in these files: `detectorRows({ entity })`, `runBusinessQuery({ entity })`, and `getStageKeysByType` (= `pipeline_stages`) |
| RR-2 | §7 RC-11 paragraph, §9, R-10 | **The straddle is decided by when the stored figure was counted, not when the owner acted.** An acted card's `affected_count` is frozen at its last detection (`acted` is not in `SAME_FINDING_STATUSES`). A card counted at 03:30 under the old code and acted on after a 10:00 deploy has `actionAt` after the change but a before-figure from the old definition, so an `actionAt` test credits it. `findDue` must also select `detected_at`. The guard runs before the gap fallback whenever that fallback's baseline is the stored `affected_count`, as well as before the re-run, and applies to `dismissed` outcomes too. **Preferred implementation:** a `definitionVersion` on `DetectorDefinition`, stamped into `process_parameters` by `createDetectionResult`. A missing stamp reads as v1. A stored version different from the current one means `unmeasurable`. This is exact and needs no deploy date, and the RC-9 merge already carries the fresh stamp on a recount. If a date is kept instead, it must be **no earlier than the production deploy** (a late date only loses pairs; an early one credits unearned falls). Entries for all five changed detectors, with a test each way |
| RR-3 | §7 governing paragraph, §8, R-12, §13 FU heading | Record the OD-6 scope move: FU-1 to FU-4 are in F-2a (per RR-4 and RR-5), not follow-ups. Update the slice plan as below and remove them from F-4. Each FU gets a test in the shape of `convNoNextStepExcludesClients.test.ts`, a header update in its detector file, and a line in the module doc's change history and the PR note (nightly counts change platform-wide) |
| RR-4 | §13 FU-1 | **FU-1 in F-2a is the stage exclusion only, plus importing `ANSWERED_ACTIVITIES` in place of the literal list (no behaviour change).** "Answered by call or email" cannot be "any other activity": `enquiry_received`, `lead_alert_sent` and `contact_created` are written when the enquiry **arrives**, so every enquiry would read as answered and the detector would go silent. The answered set is also shared with the Needs-you gap `enquiry_unanswered` and with `ageOutEnquiries` (pinned by `ageOutEnquiries.test.ts`). It changes only when the owner names the activity types that mean "answered", and then as one change to the shared constant, with the gap and age-out tests, so the advisor and Needs-you cannot disagree |
| RR-5 | §13 FU-4 | **Owner to confirm "client".** Lost and archived are clearly handled. An overdue task on an **active client** ("send the treatment plan") is work not yet done, and moving the contact to a client stage does not do it. If the owner does not confirm, F-2a excludes `lost` and `archived` only. `past_client` is not on the owner's list and stays counted |
| RR-6 | §7, §9 | **One definition of "a next step".** FU-2, FU-3 and `conv_no_next_step` must mean the same thing: a booking with status not `cancelled` and `start_time >= now`, or a task in `$semantic` `open`. Put it in one detector helper (for example `detectors/nextStep.ts`) used by all three, with a source guard that they import it. Moving `ConvNoNextStepDetector` onto it is a read-for-read swap, pinned by its existing tests. The reads are presence-only and stay under the `rangeCap` ceiling; a truncated read can only over-count (fail toward alerting) |
| RR-7 | §10 RLS bullet, ENV-F2 | Do not name the advisor lint, or pre-accept it, in tracked text. ENV-F2: capture advisors (security **and** performance) before and after, privately. The tracked Evidence reads "no new advisor finding on objects this migration touched, other than the informational finding SA pre-accepted for a server-only table with no policy (detail in the private record)". Record the timing ruling above in ENV-F2's "When" |
| RR-8 | Environment changes, Rollback | Replace "No code rollback is needed" with the truth. After rollback (1), the deployed F-2b build still pins the 20261156 stamp, so the cleanup paths refuse until the stamp-pin revert deploys. After rollback (2), the purge descriptor names a table that no longer exists, so the insights-area purge errors until that revert deploys. Say that these rollbacks are for a faulty migration, and that the off switch for a misbehaving recount is reverting F-3's trigger, which leaves the tables in place |
| RR-9 | ENV-F4 | Precondition: the test account has an open `conv_pipeline_stuck` card, and the lead moved has no future booking or open task (otherwise F-2a already excludes it). Without that card the step is recorded as **not run**, never passed. Take the before-state in the same sitting, because F-2a changes the nightly counts |
| RR-10 | §10 claim RPC | State the language. `RETURNS TABLE(lease_token, counted_from)` makes OUT names equal to column names, the classic PL/pgSQL ambiguity. Use `LANGUAGE sql`, or PL/pgSQL with every reference qualified, and have the local-Postgres lease test execute both functions. Note in §5.2 that new rows are FK-checked despite `NOT VALID`: a user with no `business_profiles` row gets an RPC error and fails closed, which is intended |

#### Adjusted slice plan (marked by SA)

| Slice | Branch (proposal) | Content | Gate |
|---|---|---|---|
| F-1 | `fix/advisor-counted-at` | As built | ✅ Code approved → QA |
| **F-2a** Handled is not counted (OD-1, OD-6) | `fix/advisor-handled-not-counted` | `conv_no_next_step` excludes client stage types (OD-1); FU-1 stage exclusion plus the `ANSWERED_ACTIVITIES` import (RR-4); FU-2; FU-3; FU-4 (RR-5); the shared next-step helper (RR-6); the definition guard (RR-2) for all five; detector headers; module doc and change history; PR note on the nightly change and the `pipeline_stall` effect. **No migration, no environment change, no LLM change** | Starts when RR-2 to RR-6 are folded. Does not touch `quietIsDisplayOnly.guard.test.ts`, so it does not wait on RC-12. Merges first |
| **F-2b** Recount engine | `fix/advisor-recount-engine` | The previous F-2 row minus OD-1 and RC-11, with the declarations from RR-1 | Branches after the chat-removal work lands (RC-12) **and** after F-2a merges, so it declares the narrowed reads. ENV-F0 at kickoff; ENV-F1 to F3 as written, with RR-7 and RR-8 |
| F-3 | `fix/advisor-recount-trigger` | Unchanged | After ENV-F2 and ENV-F3 |
| F-4 | later | Unchanged, minus FU-1 to FU-4 | — |

**Why the split:** F-2a is reviewable on its own and needs no migration. It delivers OD-6 at the next nightly run, before any recount exists. It also keeps a detector-definition change from hiding inside a ~20-file engine PR, and the outcome guard lands with the definitions it protects.

### Re-check approval
[x] F-1 code approved for QA
[x] F-2 cleared to start as F-2a / F-2b, on the conditions above (RR-1 to RR-10 are workplan edits; RR-5 awaits the owner's answer but does not block F-2a starting)

### SA Code Review: F-2a

**Code Review by SA — 2026-12-10**
**Status:** ✅ Code Approved for QA (no blocking item; comments 1 to 3 are recommended before RM, none needs a re-review)

Diff read (uncommitted on `fix/one-chat-stack`, F-2a files only; the chat removal and the TL fixes in `NeedsYouCard.tsx`, `needsYouPresenter.ts`, `BookingsTab.tsx`, `moneyItems.ts` were not reviewed here): `leads/enquiryAnswered.ts`, `detectors/nextStep.ts`, `detectors/definitionVersions.ts`, `detectors/types.ts`, `BaseDetector.ts`, the five detectors, `MeasurementRepository.ts`, `MeasurementService.ts`, `gaps/definitions.ts`, `reactions/ageOutEnquiries.ts`, `CRMContactRepository.listEnquiriesCreatedBetween`, `CRMActivityRepository.answerActivitiesFor`, the module doc line, and the five new or updated test files.

**Tests run 2026-12-10:** `npx jest lib/business-os/insight/ lib/business-os/gaps/ lib/business-os/reactions/ lib/business-os/leads/ app/api/business-os/gaps/ lib/repositories/__tests__/`: **349 suites, 5,929 tests, all pass**. `npx jest --clearCache` run afterwards.

**Live schema (read-only):** `npm run schema:check` (replays every `.select()` as `limit(0)`, dirty tree included) reports no broken select on `crm_activities` (`contact_id, activity_type, activity_date`), `crm_contacts` (`stage` in the gap and in `listEnquiriesCreatedBetween`) or `crm_pipeline_stages` (`stage_key`; `stage_type`, the gap's filter column, is proved by other replayed selects of it). The BizQL fields the detectors read (`activities.activity_date`, `contacts.stage`, `pipeline_stages.stage_key` / `stage_type`) are declared in the catalog. No owed column check for F-2a. (The 23 broken selects the run reports are all pre-existing and outside this slice.)

#### Exclusions against the owner decisions

| Decision | Code | Verdict |
|---|---|---|
| OD-1 | `ConvNoNextStepDetector`: `HANDLED_STAGE_TYPES` = terminal ∪ `CLIENT_STAGE_TYPES` (from `StageTypeUtils`); next step through the helper, read-for-read | ✅ |
| FU-2 / FU-3, RR-6 | `CrmColdLeads` and `ConvPipelineStuck` ask `contactsWithANextStep` only about the quiet ids; stuck still excludes clients in the query | ✅ Same id lists already passed to the activity reads, so no new `in`-size risk |
| OD-8 | `ConvFollowupOverdue` drops tasks whose contact's stage type is `lost` / `archived`; active client, `past_client` and contact-less tasks stay; downstream figures use the filtered list | ✅ |
| OD-9 | One list `ENQUIRY_ANSWER_ACTIVITIES`; every reader filters on it in the query and `answeredEnquiryIds` re-checks the type, so an arrival row cannot answer even if a caller passes it | ✅ Every writer of `email` (chat send, invoice note, `logEmail`) is outbound; `reply_drafted` / `reply_needs_owner` (inbound, receptionist) are not answers |
| OD-10 | `enquiryClosedByStage` on type `client` / `lost` / `archived`; `past_client` stays, in the detector, the gap and the age-out | ✅ |
| OD-11 | `ENQUIRY_WINDOW_DAYS` = 14; `ENQUIRY_UNANSWERED_DAYS` aliases it; `sales_stalled` reads `created_at >= now - 14 d` | ✅ |
| OD-12 | Any logged `call` answers, no direction | ✅ Already so in the code; R-12 closed |

#### The shared "answered"

- **Arrival rows never answer:** pinned twice (query filter and the pure function) and by a test that the two lists never meet. ✅
- **5-minute skew:** correct and necessary. Manual activities (`/api/crm/activities`) and the repository default stamp `activity_date` as now, so nothing back-dates an answer by hand; the skew only absorbs app-vs-database clock. ✅
- **Undated answer counts:** accepted; `activity_date` has a `now()` default, so this branch is near-dead and fails toward "answered" only for a row with an explicit NULL, which is the pre-F-2a behaviour. ✅
- **Booking at any time, any status:** unchanged from before (a cancelled booking also answers). Accepted as the reading of "a meeting booked"; not an F-2a change. ✅

#### Tenant scoping and row caps

| Read | Scope | Cap |
|---|---|---|
| `answerActivitiesFor` | `.eq('user_id', userId)`, ids from the cron's own rows | `AGE_OUT_PAGE` = 1,000 |
| `listEnquiriesCreatedBetween` (+ `stage`) | Cross-tenant by design (cron sweep), unchanged; `userId` for every later write comes from the row | ≤ 1,000 (unchanged) |
| `crmPipelineStagesRepository.list` (age-out) | `.eq('user_id')`, no side effect | uncapped, a handful of rows per owner |
| Gap `answeredOrBooked`, `enquiryClosedStageKeys` | `.eq('user_id')` on each | 1,000 / a handful |
| `contactsWithANextStep`, detector stage reads | `detectorRows` (the compiler adds the owner filter) | `DETECTOR_ROW_CEILING` 500 |

No caller-supplied id; nothing new under `tenant-isolation-guard` step 1. ✅

#### RR-2 guard (Dev's stricter version)

**Ruling: accepted, and it is the correct reading, not only a stricter one.** `GAP_MEASURABLE_DETECTORS` pairs only `conv_followup_overdue` with a gap (`enquiry_unanswered`), and that gap's population changed in this slice, so a `gapAtAction` taken before deploy is the old population. Refusing both fallbacks on any version mismatch is exact. Verified: the stamp travels in `process_parameters`, which the open-card update branch of `InsightRepository.create` overwrites together with `affected_count`, so the figure and its version can never come from two different runs. The series path is untouched (the `derived_metrics` series are not computed by these detectors). Cost as stated in R-10: open cards of the five measure `unmeasurable` until counted under v2.

#### Invariants

- Each detector still fires when nothing was handled: one test per detector in `handledIsNotCounted.test.ts`. ✅
- Quieting stays display-only: no new file imports quiet state; the `quietIsDisplayOnly` guard diff belongs to the chat-removal work, not F-2a. ✅
- No detector deleted, disabled or skipped. ✅
- `ENQUIRY_FORM_SOURCES` reuse: same two values, no behaviour change. ✅ The email-enquiry tag drift (gap counts tagged email enquiries, `sales_stalled` does not) remains pre-existing; now that both share "answered" it is the only remaining difference between the two surfaces. Follow-up, not F-2a.
- No `console.*` in any touched file. `gaps/definitions.ts` reads through `supabaseServer` directly (66 uses, pre-existing pattern of that file, CLAUDE.md rule 1); the new `enquiryClosedStageKeys` follows the file and is user-scoped. Flagged, not blocking.

#### Code Review Comments

| # | Where | Comment | Priority |
|---|---|---|---|
| 1 | `CRMActivityRepository.answerActivitiesFor` / `ageOutEnquiries.ts` | The age-out is the one reader where a truncated read fails the **wrong** way: a missing answer records a false "ignored" (learning-loop data), where its own rule is "could not tell → record nothing". Widening to `email` raises the row count. Treat a full page (`data.length === AGE_OUT_PAGE`) as could-not-tell (`failed += 1`, logged). The gap and the detectors are fine as they are: there truncation only over-counts | Medium (recommended before RM; no re-review) |
| 2 | `CRMActivityRepository.contactIdsWithActivities` | **Ruling: keep it** (no-deletion preference; harmless). But its doc comment still says it is the age-out's read. Say it has no caller since F-2a and point to `answerActivitiesFor` | Low |
| 3 | `gaps/definitions.ts` `answeredOrBooked` | `replied.error` / `booked.error` are dropped silently (pre-existing). The direction is safe (nobody cleared), but a broken read now hides behind a card that merely looks busy. Add a `logger.warn` as `enquiryClosedStageKeys` does | Low |

#### Optimisation Suggestions

- `ENQUIRY_CLOSED_STAGE_TYPES` is converted to a `Set` in three places; a `isEnquiryClosingStageType` helper in `enquiryAnswered.ts` would leave one.
- The PR note should name `sales_stalled`'s new 14-day ceiling explicitly: a business with old unanswered form enquiries sees that card drop or close at the next 03:30 run.

#### Rulings

- RR-2 stricter guard (both fallbacks, acted and dismissed): **accepted**.
- `contactIdsWithActivities` kept unused: **accepted** (comment 2).
- `.limit(1000)` added to the gap's two answer reads: **accepted**.
- Booking of any status answers: **accepted**, unchanged behaviour.
- OD-12 recorded; R-12 closed.

### Code Approved for QA: Yes

QA's critical path: on the test account (never the chat eval account), a form enquiry with only a logged call after arrival leaves the Needs-you row; a contact moved to `lost` leaves it; a `past_client` stays. The advisor detectors change at the next nightly run, so QA records their before-state in the same sitting.

## QA Testing Report

### QA: F-1 and F-2a

**QA, 2026-12-10**
**Test mode:** full
**Strategy used:** A and B (Jest unit and mocked-integration suites, run on explicit paths), plus a code read of the F-1 and F-2a diffs against §4, §7, §8.1, §8.2 and OD-1 to OD-12. D (manual browser and test-account check) is **owed**, not run: see below.
**Focus:** ui (F-1), pipeline / schema / security (F-2a)
**Skipped:** manual check on localhost and the test account (QA brief: read and run tests only, no DB writes); full suite, tsc and build (brief)
**Input source:** prompt keywords (TL brief)

**Runs (uncommitted tree on `fix/one-chat-stack`; the chat removal and the TL Needs-you / Money fixes were not exercised specifically):**

| Run | Paths | Result |
|---|---|---|
| `npx jest <paths>` | `lib/business-os/insight/`, `lib/business-os/gaps/`, `lib/business-os/reactions/`, `lib/business-os/leads/`, `app/api/business-os/gaps/`, `lib/repositories/__tests__/`, `components/business-os/insight/__tests__/`, `lib/business-os/learning-loop/`, `lib/business-os/briefing/`, `lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts` | **410 suites, 6,641 tests, all pass** |
| G8 gate: `NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>` | same | **410 suites, 6,641 tests, all pass.** Record files: 11 lines, all `{"worker"` liveness lines; **0 non-worker lines** (no connection attempted) |
| Cleanup | | `npx jest --clearCache` run; scratch record dir and logs deleted |

#### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| F-1 line under the title, from `detected_at`, business timezone | ✅ | Pass | Render test asserts placement directly under the title; day and hour through `businessDateKey` / `businessHhmm`, never the browser clock |
| F-1 four forms, exact copy en/he/es | ✅ | Pass | Dictionaries read by QA: he "נכון לבוקר, {time}", "נכון להיום, {time}", "נכון לאתמול, {time}", "נכון ל-{date}, {time}"; en and es match §4 word for word; `checking` key present in all three; same placeholders; parity guard green |
| F-1 morning ends at 12:00; 24h | ✅ | Pass | `hour < 12` on the business clock; `HH:mm` zero-padded 24h in every language |
| F-1 midnight / timezone | ✅ | Pass | 23:50 Jerusalem read at 00:30 is yesterday from a UTC laptop; same pair in New York is today; DST day; Jerusalem summer; 00:00:30 stamp read at 23:59:30 is `today_morning` (SA comment 1); unknown zone falls back |
| F-1 hidden on resolved / handled / idle / missing / future | ✅ | Pass | `!isResolved && !wasHandled` (`acted`, `automated`); no stamp, unparseable, or more than 2 min ahead returns null. Idle card is a separate component (`AdvisorIdleCard` in `LiveDashboard.tsx`) and never mounts `CountedAtLine`; dismissed cards leave the carousel |
| F-1 RTL | ✅ | Pass (Jest) | All four forms in Hebrew; RTL layout and Heebo font asserted. Visual check owed |
| OD-1 client stage out of `conv_no_next_step` | ✅ | Pass | `HANDLED_STAGE_TYPES` = terminal (`past_client`, `lost`, `archived`) plus `CLIENT_STAGE_TYPES` (`client`); terminal and next-step exclusions kept; still fires on leads with nothing planned |
| FU-2 / FU-3 future booking or open task out of `crm_cold_leads`, `conv_pipeline_stuck` | ✅ | Pass | Both call `contactsWithANextStep` on the quiet ids only; cancelled or past booking and completed task are not next steps; stuck still excludes clients; guard pins the one helper |
| OD-8 `conv_followup_overdue` drops only lost / archived | ✅ | Pass | Local set `['lost','archived']`; active client, `past_client` and contact-less tasks still counted; severity and figures use the filtered list; quiet when only closed contacts remain |
| OD-9 / OD-12 one shared "answered" (email, call, meeting, quote after arrival; arrival rows never) | ✅ | Pass | `ENQUIRY_ANSWER_ACTIVITIES` read by the gap, the age-out and `sales_stalled` (source guard); every reader filters in the query and `answeredEnquiryIds` re-checks the type; the two lists never meet; 5-min skew; any `call` answers, no direction |
| OD-10 gap drops client / lost / archived, keeps past client | ✅ | Pass | Same rule in `sales_stalled` and the age-out; unreadable stage list drops nobody (gap) or records nothing (age-out) |
| OD-11 14-day limit on `sales_stalled` | ✅ | Pass | `created_at >= now - ENQUIRY_WINDOW_DAYS`; `ENQUIRY_UNANSWERED_DAYS` aliases it; under 48 h still not stalled |
| Each detector still fires when nothing was handled | ✅ | Pass | One test per detector in `handledIsNotCounted.test.ts` |
| `definitionVersion` guard: old-definition measurements unmeasurable, acted and dismissed, gap fallback too | ✅ | Pass | Guard sits before both fallbacks; decided by the row's stamp, not `acted_at`; v2 rows and unchanged detectors measured as before. QA checked that every cron write of `processParameters` (coverage, handled_by, learned, entity_partition) and `gapAtAction` spreads the existing object, so the stamp is not lost after detection |
| Age-out treats a capped answers read as could-not-tell | ✅ | Pass | `answers.data.length >= ANSWER_ACTIVITIES_PAGE` logs at `warn`, `failed += 1`, records nothing |
| Tenant scoping | ✅ | Pass | `answerActivitiesFor`, gap reads and `enquiryClosedStageKeys` carry `.eq('user_id', userId)`; detector reads through `detectorRows`; age-out scopes each read to the row's own user (test); no caller-supplied id |
| No `console.*`, no em dash | ✅ | Pass | 0 `console.` in all 17 touched F-1 / F-2a source files; 0 em dashes in added lines of those files and the dictionaries |
| Manual: Needs-you row and "counted at" on localhost | ❌ | Not run | Owed, see below |

#### Issues Found

**Bugs (must fix before commit):** none.

**Performance issues:** none found.

**Edge cases (nice to fix, none blocking):**
1. `ConvFollowupOverdueDetector` keeps its own `['lost','archived']` set rather than a shared constant; correct per OD-8, but a second literal stage list. Low.
2. `CountedAtLine` computes its label at render (SA F-1 comment 2, accepted): a card left open across 12:00 or midnight keeps the old wording until the next render.

#### Owed manual check (not run by QA; needs the owner or TL in one sitting, on a test account, **never** `b509258d`)

1. Record the before-state of `conv_no_next_step`, `crm_cold_leads`, `conv_pipeline_stuck`, `conv_followup_overdue` and `sales_stalled` on the test account (open cards, `affected_count`, `detected_at`), because the counts change at the next 03:30 run.
2. A form enquiry whose only answer is a `call` logged after it arrived leaves the Needs-you unanswered-enquiry row.
3. A contact moved to a `lost` stage leaves the row; a contact moved to `past_client` stays.
4. On localhost, an open advisor card shows the "counted at" line under the title in en, he (RTL) and es, at 375 px and desktop; a resolved or acted card shows none.

Localhost runs against the production database, so steps 2 and 3 are real writes on that test account.

#### Final Status
- [x] All automated acceptance criteria pass; no bugs found
- [ ] Ready for commit: **after** the owed manual check above is recorded (CLAUDE.md: QA confirms happy path and a failure path; the automated half is done)

## Commit Info

_RM to populate._

---

## QA report: ClickUp fixes 2026-12-09

**QA, 2026-12-09**
**Test mode:** full, for the three fixes; baseline only for the fourth
**Strategy used:** A (Jest source guards plus the pure rules), typecheck, reasoning over the loop. B (live data) was **not run**: see "Blocked" below
**Focus:** ui, api
**Skipped:** `lib/business-os/gaps/definitions.ts` and `BookingsTab.tsx` (being reworked, per the brief); full suite and `next build` (per the brief)
**Input source:** prompt

### Test Coverage

| # | Fix | Tested? | Result | Notes |
|---|---|---|---|---|
| 1 | Portal keeps waiting after paying (1gaepaw0wfx), `app/book/manage/[token]/page.tsx` | ✅ | Pass | Guard: 12 / 12. Loop reasoning below |
| 2a | Portal counts a partly refunded invoice as paid (1gaepaw0wm5), portal route | ✅ | Pass (code) | Guard: 4 / 4 in `aPlanRefundIsCounted`. Live booking figures not read |
| 2b | Drawer counts plan period refunds, `CRMContactDrawerV2.tsx`, two sites | ✅ | Pass (code) | Both sites build `sessionPlan` per booking inside their own loop, so one plan's refund cannot be applied to another booking. Live booking figures not read |
| 2c | Other bookings whose display changes | ⚠️ | Not run | Blocked |
| 3 | `PortalResponse.refundableBookings` | ✅ | Pass | One constructor only: `route.ts:1313`. The only other reference is the type file. The route no longer has a typecheck error |
| 4 | Baseline for booking 122bde3a | ⚠️ | Not run | Blocked |

### Fix 1: the wait loop

Reads happen at about t = 0, 1.5+f, 3+2f, 4.5+3f and 6+4f seconds after mount (f is one fetch). The last check is at about 7.5+5f seconds. In production the gap from the Stripe event (17:35:25Z) to `paid_at` (17:35:28.447Z) was about 3.4 s. The first read lands before that and only sets the baseline. The second or third read sees the invoice paid, reads 'done' and stops. The old code stopped at the first check, about 1.5+f s in, which matches the report. A delay of 3 to 5 s is covered with room to spare.

- **Cannot run for ever:** the loop is `attempt < 5 && live`, and each pass waits on one fetch and one 1.5 s timer.
- **Stops after unmount:** cleanup sets `live = false`, which is checked after every wait and in the loop condition. A fetch already under way still finishes and sets state on an unmounted component. That is harmless in React 18.
- **Re-run:** `loadBooking` depends only on `[token]`, so the effect does not re-run while the loop is going.

### Issues Found

#### Bugs
None in the three fixes.

#### Risks / Edge cases
1. **Localhost cannot show fix 1 (dev only, existed before this change). Severity: Low.** Next 14's App Router runs React Strict Mode by default (`next.config.js` does not set `reactStrictMode`), so in dev the effect runs twice. The first run strips `?payment=success` and starts the loop. Its cleanup then sets `live = false`. The second run finds no marker and returns. So in dev the loop dies after one read. A production build runs the effect once. **Check fix 1 on Vercel, not on localhost.**
2. **A failed first read ends the wait. Severity: Low.** On a quiet read that fails, `payment` stays null. `settled(null)` is 'done', so the loop stops after one pass. Only matters when the first read errors.
3. **The drawer takes the larger sum, not both added. Severity: Low.** If one booking had a refund on a non-period invoice (counted in `refunded_total`) and also a period refund, the drawer would show only the larger of the two. This is a deliberate choice to avoid double counting.
4. **A period's refund is read from its charge when it has one.** `buildSessionPlan` uses `refundedByTransaction` when the period has `transaction_id`, and falls back to the invoice only when it has none. If the refund was recorded on the period's invoice but not on its charge, `stage.refundedAmount` is empty. The drawer would then show 0 unless the booking's own invoice is the refunded one. Check this against booking b8866b50 when the live read is possible.
5. **Display change for fully refunded invoices.** A `refunded` invoice now counts toward the portal's `paidTotal`. Before, it did not. `state` still reads 'refunded' only when `booking.payment_status` is 'refunded'. A booking whose invoice is fully refunded but whose `payment_status` is not updated will now show 'paid' with the amount and a refunded line. Before, it showed 'none' or 'paid' with no amount. The live count in 2c was meant to size this.
6. **Unrelated red test.** `meetingStepNamesTheDay.guard.test.ts` fails 2 of 9. It reads `BookingsTab.tsx`, which now uses `currentSlot.start_time` where the guard expects `booking.start_time`. That file is the in-progress rework of 1gaepaw0wjg. The Developer must update that guard before shipping.

### Hand-computed figures (from the reported case; not checked against live data)

The case: two $50 periods, both paid, and $25 of period 1 refunded, so period 1's invoice reads `partially_refunded` with `refunded_amount` 25.

- **Portal, now:** `settled` has both invoices, so `paidTotal` is 100. Charges are not added, because their `invoice_id` is set. `refundedTotal` is 25. `outstanding` is 0, so `state` is 'paid', `amount` 100 and `refunded` 25.
- **Portal, before:** only the `paid` invoice counted, so `paidTotal` was 50.
- **Drawer:** `max(refunded_total, sum of period refunds)`. If the booking's invoice is period 2: max(0, 25) = 25. If it is period 1: max(25, 25) = 25, counted once. With 100 collected, 75 is kept.

### Blocked: live reads (2-prod, 2c, 4)

The Supabase MCP `execute_sql` tool was not available to QA in this session. The brief allows live reads only through that tool. QA used no other route, because localhost `.env.local` points at production. Queries to run (read only):

```sql
begin read only;
select id, amount, status, refunded_amount, refund_status from payment_invoices where booking_id = 'b8866b50-aada-44d5-bc30-11fe718fb655';
select installment_number, amount, status, invoice_id, transaction_id from payment_plan_installments where plan_id = 'c801d31b-9cf8-4478-a69f-3b9f5f26e2e4' order by installment_number;
select id, amount, status, invoice_id, refunded_amount from payment_transactions where booking_id = 'b8866b50-aada-44d5-bc30-11fe718fb655';
select status, count(*) from payment_invoices where status in ('partially_refunded','refunded') and booking_id is not null group by status;
select start_time, meeting_status, session_number, occurrence_number from scheduling_meetings where booking_id = '122bde3a-3c7a-44ee-b76b-361c5b880b44' order by start_time;
select kind, status, sent_at from lead_responses where booking_id = '122bde3a-3c7a-44ee-b76b-361c5b880b44' order by sent_at;
commit;
```

Column names were not checked against the live schema (`business-os-schema-check`). Some may differ, for example `plan_id` or whether `lead_responses` has a `booking_id` column.

### Test Outputs / Logs

- `npx jest` on the two named guards: **16 / 16 pass**.
- Wider regression run over `app/book/manage/[token]/__tests__`, `app/api/book/manage/[token]/__tests__` and `components/crm/contact-drawer/__tests__`, leaving out the in-progress `theMeetingStepShowsTheHourToCome`: **59 / 60 suites, 921 / 923 tests**. The 2 failures are item 6 above, which reads `BookingsTab.tsx`, outside this QA.
- No network: `tests/jest-no-network.ts` is in `setupFiles` (`jest.config.js:73`). No test logged a refused connection.
- `tsc --noEmit` (8 GB heap): ran to the end with exit 2 and no OOM or V8 trace. 1,722 errors repo-wide, the baseline. **0 errors** in `page.tsx`, the portal `route.ts`, `CRMContactDrawerV2.tsx`, `types/portal.ts` and the two guard tests.

### Final Status
- [x] Fixes 1, 2 (code) and 3 pass the automated checks
- [ ] Ready for commit: once the live reads above are run and match (2 and 2c), and the `meetingStepNamesTheDay` guard is green again after the 1gaepaw0wjg rework

---

## Change History

| Date | Change | Details |
|---|---|---|
| 2026-12-09 | QA: ClickUp fixes 1gaepaw0wfx, 1gaepaw0wm5, PortalResponse | Guards 16 / 16. Regression 921 / 923: the 2 failures are `meetingStepNamesTheDay`, which reads the `BookingsTab.tsx` rework. Typecheck clean on the touched files. Loop timing reasoned. Live reads blocked (no MCP `execute_sql` in the QA session), queries listed. Risks: Strict Mode stops the wait loop on localhost, a failed first read ends the wait, period refunds read from the charge first |
| 2026-12-10 | QA: F-1 and F-2a | 410 suites / 6,641 tests pass on the briefed paths; G8 no-network gate same count, 0 non-worker lines. All automated criteria pass; no bugs; two low edge notes. Manual check (test account and localhost) owed, not run |
| 2026-12-10 | SA code review F-2a; owner decision OD-12 | F-2a code approved for QA (349 suites / 5,929 tests green; live select replay clean for the new columns). RR-2 stricter guard accepted. Comments: age-out treats a full answer page as could-not-tell (Medium), stale comment on the kept `contactIdsWithActivities` (Low), log the gap's swallowed read errors (Low). OD-12: any logged call answers an enquiry, no direction; R-12 closed |
| 2026-12-10 | RR-1 to RR-10 folded; owner decisions OD-8 to OD-11; F-2a implemented (Dev) | RR-1 reads and declarations corrected (activities for cold leads and stuck, booking-link sends are `crm_activities`, three read styles); RR-2 definition version instead of a date, both fallbacks, acted and dismissed; RR-3 FU-1 to FU-5 moved to F-2a; RR-4 superseded by OD-9 (one shared "answered", mapped to activity types and tables); RR-5 answered by OD-8 (lost / archived only); RR-6 `nextStep.ts` and its guard; RR-7 advisor findings private; RR-8 rollback needs the stamp-pin revert, off switch is reverting F-3; RR-9 ENV-F4 precondition; RR-10 `LANGUAGE sql`, FK note. R-1 adds the `pipeline_stall` effect. F-2a code: §8.2. SA F-1 comment 1 test added |
| 2026-12-10 | SA re-check | F-1 code approved for QA (41 suites / 470 tests green; two low comments; helper location and two-minute allowance ruled). RC-1 to RC-13 verified, RC-11 and RC-13 need RR-2 / RR-1. Environment section checked against `supabase-ops`: timing ruling for the 20261155/20261156 window, RR-7 to RR-9. OD-6: FU-1 to FU-4 checked against the detector code and moved into a new F-2a (FU-1 stage part only; FU-4 "client" to the owner); F-2 split into F-2a / F-2b. RR-1 to RR-10 |
| 2026-12-10 | F-1 implemented (Dev) | "Counted at" line under the title of open advisor cards, from `detected_at` on the business clock: `countedAtLabel` + `CountedAtLine` in `InsightAdvisorCard.tsx`, five `insight.counted.*` keys in en/he/es as approved, render test `theCardSaysWhenItWasCounted.render.test.tsx`. Helper kept in the card file (file-scope brief); two-minute future-skew allowance. Uncommitted on `fix/one-chat-stack`. See §8.1 |
| 2026-12-10 | RC-1 to RC-13 folded in; Environment changes added (Dev) | §5 (dedicated route, lease token, `counted_from` on the DB clock, fail closed, closure only over open stories, options object, one engine per recount, exact merge, snooze-safe resolve, update-only story write, story resolved on evidence, `insight_recount`), §7 (OD-1 outcome-loop guard, conditional `pipeline_stages`), §8, §9, §10 (corrected SQL, REVOKE from PUBLIC, companions, 20261155 + generated 20261156), §12 (R-9 to R-12), new Environment changes (ENV-F0 to ENV-F4, one sitting, rollback order). For SA's re-check of those sections |
| 2026-12-10 | Owner decisions OD-6 and OD-7 | OD-6: a card the owner fixed must not alert again; confirms OD-1 and accepts SA's side-effect note; follow-ups FU-1 to FU-4 listed in §13. OD-7: `insight_recount` diary labels approved in en/he/es |
| 2026-12-10 | SA workplan review | Approved with conditions: F-1 proceeds; F-2/F-3 after RC-1 to RC-13 (lease SQL precedence, lease token, "since" from the DB clock, REVOKE from PUBLIC, migration companions + DO environment section, live-snooze race, update-only story write, story resolution on evidence only, exact `process_parameters` merge, one engine per recount, OD-1 outcome-loop definition guard, quiet guard covers the recount folders, probe honesty). Q-SA1 dedicated route; Q-SA2 new `insight_recount`; Q-SA3 cron untouched; Q-SA4 declare all seven, closure only over open stories; Q-SA5 keep the night's partition in F-2, recompute before F-4 money cards; Q-SA6 migration approved; Q-SA7 options object |
| 2026-12-10 | Owner decisions OD-1 to OD-5 | `conv_no_next_step` excludes client stages (F-2, nightly too); no "after your changes" wording; recount narration charged; closed cards leave silently; copy approved with Hebrew "נכון לבוקר" |
| 2026-12-09 | Created | Design only: "counted at" from `detected_at`, on-read change-gated recount, slices F-1 to F-4, migration 20261155 proposed, open questions for owner and SA |
