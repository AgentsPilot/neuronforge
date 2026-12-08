# Workplan: Business OS Learning Loop, Phase B

> **Last Updated**: 2026-12-08

**Developer:** Dev
**Requirement:** [BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md) (SA review: Approved with changes, 2026-12-08; owner decisions OB-1 to OB-9)
**Date:** 2026-12-08
**Status:** SA workplan review done 2026-12-08: **approved with changes** (see [SA Workplan Review](#sa-workplan-review)). WR-1 to WR-13 are folded into the slice text below (each marked with its WR id). **B-0: SA code review done, Fix Required (CR-1); CR-1 fixed by Dev, awaiting SA re-review** ([SA Code Review: B-0](#sa-code-review-b-0), [§15a](#15a-implementation-notes)). B-1 to B-6 not started.
**Branch:** one branch per slice, created by RM at each slice's kickoff (proposed names in [§4](#4-slice-overview)). B-0 is on `fix/learning-loop-phase-b-0` (RM's name; the proposed `feature/learning-loop-b0-data-gaps` was not used). This file is not code; RM decides which slice's PR carries it (proposal: B-0).

## Overview

Phase B adds two things on top of Phase A. **B2** (admin only, built first): the six Phase A §12 measures per business and per week in the Businesses drawer, and a platform-wide "Double contact" tile on the Health landing. **B1** (every owner): an advisor type the owner turns down three times in a row goes quiet, the app asks once "not relevant, or not now?", and the owner can see every quiet type and bring it back. This workplan follows the SA's slice order SB-9 exactly (B-0 to B-6). For each slice it lists the files to touch (paths checked against the tree on 2026-12-08), new files, tests, the source-text guards each slice touches or must keep green, the one table migration (B-4) with its pre-check, checker and rollback, and the flag plan. It covers every item the SA approval asked for ([§2](#2-items-the-sa-approval-asked-the-workplan-to-cover)). Where a ruling cannot be built exactly as written, it is listed in [§14](#14-questions-for-sa-before-code) with a default, not decided silently.

---

## Table of Contents

1. [Analysis summary](#1-analysis-summary)
2. [Items the SA approval asked the workplan to cover](#2-items-the-sa-approval-asked-the-workplan-to-cover)
3. [Shared design](#3-shared-design)
4. [Slice overview](#4-slice-overview)
5. [Migration reservations](#5-migration-reservations)
6. [Slice B-0: data gaps for §12](#6-slice-b-0-data-gaps-for-12)
7. [Slice B-1: measures route](#7-slice-b-1-measures-route)
8. [Slice B-2: drawer section](#8-slice-b-2-drawer-section)
9. [Slice B-3: Health tile](#9-slice-b-3-health-tile)
10. [Slice B-4: quiet state, no UI](#10-slice-b-4-quiet-state-no-ui)
11. [Slice B-5: question and filter](#11-slice-b-5-question-and-filter)
12. [Slice B-6: hidden list and undo](#12-slice-b-6-hidden-list-and-undo)
13. [Post-deploy and env steps (consolidated)](#13-post-deploy-and-env-steps-consolidated)
14. [Questions for SA before code](#14-questions-for-sa-before-code)
15. [Task checklist](#15-task-checklist)
    - [Implementation notes](#15a-implementation-notes)
16. [Risks](#16-risks)
17. [SA Workplan Review](#sa-workplan-review)
18. [SA Review Notes](#sa-review-notes)
19. [QA Testing Report](#qa-testing-report)
20. [Commit Info](#commit-info)
21. [Change History](#change-history)

---

## 1. Analysis summary

| Area | What Phase B touches |
|---|---|
| Interpretation | `lib/business-os/insight/learn/attention.ts`, `learn/types.ts`, `learn/buildLearned.ts` (**unchanged**, and it does **not** pass the quiet reader: SA WR-3), new `learn/reactionMeaning.ts` (SB-4) |
| Gate interval | `lib/business-os/jobs/preSendGate.ts` (`minIntervalFor`, private today, :174), `lib/business-os/jobs/jobs.ts` (`JOB_KEYS`), new `lib/business-os/jobs/minInterval.ts` |
| Admin readers | `lib/repositories/OwnerReactionRepository.ts`, `ClientSendDecisionRepository.ts`, `CRMActivityRepository.ts`, `CRMContactRepository.ts`, `AuditTrailRepository.ts`, `ArchiveRepository.ts` (`getLatestCutoff`, existing, read only), `lib/repositories/types.ts` |
| B2 route and computation | new `app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts`, new `lib/business-os/learning-loop/` (pure: `weekRange.ts`, `weeklyMeasures.ts`, `doubleContact.ts`, `countedSince.ts`) |
| B2 drawer | `app/admin/users/components/BusinessOsPanel.tsx`, `drawerFolds.tsx` (`Fold`, `ShowMoreList`, existing), `DrawerBox.tsx`, new `LearningLoopMeasuresSection.tsx`; helpers `app/admin/components/layout/AdminStates.tsx`, `readAdminResponse.ts`, `readJsonBody.ts`, `adminFormat.ts` (`formatUtc`) |
| Health | `app/api/admin/health-summary/route.ts`, `lib/admin/health/rules.ts`, `healthTypes.ts`, `evaluateHealth.ts`, `app/admin/components/health/HealthGrid.tsx` |
| G-1 | `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts` (one caller: `lib/business-os/bizql/mutate/MutateExecutor.ts` :425, unchanged), `lib/audit/events.ts`, `lib/audit/eventAudience.ts`, `lib/audit/filterOptions.ts` (group label, found at B-0) |
| Quiet state | new table (B-4), new `lib/repositories/AdvisorQuietStateRepository.ts`, `lib/utils/featureFlags.ts`, `lib/business-os/purge/descriptors.ts`, `lib/business-os/businessOwnedTables.ts`, `supabase/migrations/20260916_business_data_ownership.sql` (the `business_owned` array, precedent 20261145), `scripts/generate-test-account-cleanup-sql.ts` |
| Advisor surfaces | `app/api/business-os/insights/route.ts` (GET filter, POST press-time spell and answer), new `app/api/business-os/insights/quiet/route.ts` (undo), `lib/business-os/insight/reporting/AutonomousWorkFeed.ts` (My Day pending list), new `lib/business-os/insight/visible/quietFilter.ts`, `lib/business-os/insight/visible/rollUp.ts` (read only), `hooks/useInsights.ts`, `components/business-os/insight/LiveDashboard.tsx` (prop pass only), `components/business-os/insight/InsightAdvisorCard.tsx` (4,023 lines), `lib/business-os/translations/{en,he,es}.ts` |
| Docs | `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` (register row), `docs/feature_flags.md` (new flag), `docs/architecture/BUSINESS_OS_INSIGHTS_MODULE.md` (quiet filter, as-built) |

**Facts re-checked on 2026-12-08 that shape the plan**

| # | Fact | Effect on the plan |
|---|---|---|
| E-1 | The dashboard advisor carousel is fed by `GET /api/business-os/insights` (`findActive` + `getCorrelatedInsights`), read by `hooks/useInsights.ts` into `LiveDashboard.tsx`, which does roll-up **client-side** (`cardThisBelongsInside`, :766) and renders `InsightAdvisorCard`. It does not go through `buildBusinessState` | The quiet filter runs in the GET (server), reading the quiet part once per request, before the client's roll-up sees the list. See [§2.5](#25-roll-up-order-sb-5) |
| E-2 | **The daily briefing and its email carry no advisor lines today.** `BriefingFactsService.ts` reads no `insights` row and imports no insight repository; `BriefingNarrator.ts`, `BriefingStore.ts`, `DailyBriefingDispatchService.ts`, `lib/email/templates/daily-briefing.ts` and `app/api/cron/daily-briefing/route.ts` name no insight | B1-R5's "briefing's advisor lines" has nothing to filter. A guard keeps it true ([§2.8](#28-push-surface-list)) |
| E-3 | `InsightPrioritizer.getDigestInsights` (`lib/business-os/insight/prioritizer/InsightPrioritizer.ts` :876) has **no caller** | No digest exists to filter. Not touched (dead code, flagged, not extended) |
| E-4 | `AutonomousWorkFeed.getPendingInsights` lists `status = 'new'` insights for My Day, inside the same GET (`includeMyDay`) | A push surface: filtered with the same quiet set |
| E-5 | `POST /api/business-os/insights` validates `insightId` as a uuid on every action, then `findById(insightId, user.id)` | The answer fits this route (SB-2). Undo is keyed on the type, not an insight, so it is a sibling route ([§2.2](#22-press-time-spell-answer-and-undo-sb-2)) |
| E-6 | `runAction` in `useInsights` returns a boolean, and the card awaits `onAction('dismiss' | 'snooze')` (`InsightAdvisorCard.tsx` :1332, :1354) | The `askQuiet` signal reaches the card through hook state, not a changed return type, so the other callers are untouched |
| E-7 | Static detector labels exist as `insight.detector.<id>` in en, he and es, **24 keys each**. *Corrected by SA WR-12:* the catalog holds **50 detector classes** (51 `.ts` files with `BaseDetector`, plus `__tests__`), so **26 detectors and every `correlated_*` pattern have no static key** | Hidden-list labels: static key first, then the newest insight title (owner view only, SA condition 1), which covers the 26 and the stories with no new copy. Dev lists them in B-6 (task 6.5) |
| E-8 | `minIntervalFor` (`preSendGate.ts` :174) is async and private; it resolves `sender_constant` jobs by dynamic import | Moved to `lib/business-os/jobs/minInterval.ts` and exported, unchanged in behaviour ([§2.7](#27-interval-resolver-and-lookback-reads)) |
| E-9 | A new tenant table is registered in five places (precedent 20261145/20261146): `purge/descriptors.ts`, `businessOwnedTables.ts`, the `business_owned` array in `20260916_business_data_ownership.sql`, the export classification (`data-export/__tests__/exportClassification.test.ts`, `purge/__tests__/classification-baseline.json`), and the generated operator cleanup function (a **second, generated migration**: the new `insight_id` FK must enter the generator's FK review) | B-4 ships the table migration and a generated cleanup migration. See W-Q1 |
| E-10 | `alertOwnerOfEmailEnquiry` has 11 reasons (`EmailEnquiryAlertReason`); the outer `try` returns `threw` on any throw | G-1 audit is written once, in the outer function, after the outcome is known ([§2.6](#26-g-1-reason-table-sb-6)) |
| E-11 | `client_send_decisions` merges: slice 5a #767 (2026-12-08 14:32 UTC), slice 5b and slice 6 together in #768 (16:21 UTC), slice 7 #771 (17:32 UTC), slice 8 #772 (20:12 UTC); slices 2 and 3 #764 (03:11 UTC) | Source of the "counted since" constants ([§3.4](#34-counted-since-b2-r8)) |
| E-12 | No file Phase B touches contains `console.*` (counted 2026-12-08 across every file in the table above, 0 each; `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` names `console.error` 3 times in prose, which is not code) | Nothing to flag under CLAUDE.md § Logging. Each slice re-counts at code review |

**Deprecated patterns found (flagged, not extended):** `app/api/business-os/insights/route.ts` GET reads `insight_actions` with `supabaseServer.from(...)` directly (rule 1), and `AutonomousWorkFeed.ts` reads `insights` directly. Phase B adds no direct query to either; every new read goes through a repository method. `InsightPrioritizer.getDigestInsights` (`lib/business-os/insight/prioritizer/InsightPrioritizer.ts`) is dead.

---

## 2. Items the SA approval asked the workplan to cover

### 2.1 Quiet-state table, RLS and the registrations (SB-1)

**Table `public.advisor_quiet_state`** (name proposed; SA may rename before B-4).

| Column | Type | Rule |
|---|---|---|
| `id` | `uuid PK default gen_random_uuid()` | |
| `user_id` | `uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE` | plus `advisor_quiet_state_business_fk` → `business_profiles(user_id) ON DELETE CASCADE NOT VALID` (the 20261145 pairing) |
| `recommendation_type` | `text NOT NULL` | CHECK `length(recommendation_type) BETWEEN 1 AND 200`. UNIQUE `(user_id, recommendation_type)` |
| `state` | `text NOT NULL` | CHECK in `('quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered', 'shown')` |
| `hidden_until` | `timestamptz NULL` | CHECK shape: `quiet_not_now` and `quiet_unanswered` need it set; `quiet_not_relevant` and `shown` need it NULL. NULL with `quiet_not_relevant` means "until undone" (no sentinel date) |
| `run_from` | `timestamptz NOT NULL` | Reactions at or before it never count toward the next run (B1-R3) |
| `insight_id` | `uuid NULL REFERENCES insights(id) ON DELETE SET NULL` | The card that triggered the spell (for the hidden-list fallback title) |
| `created_at`, `updated_at` | `timestamptz NOT NULL DEFAULT now()` | `updated_at` set by the repository on every write (no trigger, so no function and nothing for the definer guard) |

- **RLS:** enabled; one policy, owner `SELECT` (`auth.uid() = user_id`, `TO authenticated`). No insert, update or delete policy. `REVOKE ALL ... FROM anon`; `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ... FROM authenticated`; `GRANT ALL ... TO service_role`. Same shape as 20261145.
- **No function.** Every write is a plain statement through the service role in the repository, so the migration adds no `SECURITY DEFINER` surface.
- **Effective quiet** (SB-3) = `state` is one of the three quiet values AND (`hidden_until` IS NULL OR `hidden_until > now`). A `quiet_not_now` row whose date passed stays as it is; it simply stops being effective, and its `run_from` still bounds the next run.

**Registrations (B-4, all in the same PR):**

| Where | Entry |
|---|---|
| `lib/business-os/purge/descriptors.ts` | `{ table: 'advisor_quiet_state', level: 'reset', area: 'insights', scope: { kind: 'user_id' }, order: ORDER.LEAF, snapshot: 'rows', export: exclude(EXPORT_REASON.ACTIVITY, ...) }` with notes naming both FKs and "nothing points at it, so LEAF" |
| `lib/business-os/businessOwnedTables.ts` | the table name |
| `supabase/migrations/20260916_business_data_ownership.sql` | the name in the `business_owned` array for a fresh install (precedent: 20261145 added `client_send_decisions` there); checked by `lib/business-os/__tests__/businessOwnedTables.test.ts` |
| `lib/business-os/data-export/__tests__/exportClassification.test.ts`, `lib/business-os/purge/__tests__/classification-baseline.json` | +1 excluded table (activity), counts updated with a dated comment |
| `scripts/generate-test-account-cleanup-sql.ts` | FK review rows `['advisor_quiet_state', 'advisor_quiet_state_business_fk', 'user_id']` and `['advisor_quiet_state', 'advisor_quiet_state_insight_id_fkey', 'user_id']`; `FUNCTION_MIGRATION` bumped to 20261153 chained on 20261148; new `FUNCTION_MIGRATION_PURPOSE` and `ROLLBACK_CONSEQUENCE`; regenerated outputs (`scripts/test-account-cleanup-check.sql`, `scripts/test-account-cleanup-delete.sql`, the migration, its rollback, `lib/business-os/test-account-cleanup/cleanupFunctionVersion.generated.ts`) |

**Repository `AdvisorQuietStateRepository`** (built with the `new-repository` skill: client injection, `RepositoryResult`, `.eq('user_id', userId)` on every query, no delete method):

| Method | Statement |
|---|---|
| `listForUser(userId)` | select `recommendation_type, state, hidden_until, run_from, insight_id, updated_at`, user-scoped, `.limit(1000)` (types are bounded by the detector catalog, well under 1,000); an error is returned, never swallowed |
| `startSpell(userId, type, insightId, runEndsAt, now)` | **Insert first**: `quiet_unanswered`, `hidden_until = now + 30 days`, `run_from = runEndsAt` (WR-2: the database `created_at` of the newest reaction counted in the run, i.e. the triggering press as read back by `learnQuiet`, never the app clock). **Only on unique violation `23505`**, a conditional update of the existing row **only where it is not effective**. WR-1: never `UPDATE` + `.or()` + `.select()` (42703 in production, `supabase-ops` §7). Use two conditional updates with no `.or()`, each with `{ count: 'exact' }` and no `.select()`: first `.eq('state', 'shown')`; if `count === 0`, then `.in('state', ['quiet_not_now', 'quiet_unanswered']).lt('hidden_until', now)`. `started = count === 1` from whichever ran. A row that is effective is never touched, which makes "asked once per spell" a database fact. A repository test pins this call shape |
| `answer(userId, type, answer, now)` | update where `state = 'quiet_unanswered'` and effective: `quiet_not_now` keeps `hidden_until`; `quiet_not_relevant` sets it NULL. Returns `answered: boolean` |
| `showAgain(userId, type, now)` | update where the row exists for this user and type: `state = 'shown'`, `hidden_until = NULL`, `run_from = now` (the app clock is acceptable here, WR-2: no card of the type is on screen between the undo and the next load). Returns `found: boolean` (from `{ count: 'exact' }`, no `.select()`, WR-1) |

### 2.2 Press-time spell, answer and undo (SB-2)

**Press (in the existing POST, `dismiss` and `snooze` branches).** After `repository.dismiss` / `repository.snooze` succeeds (the route now checks its `error`; today it ignores it), and only when `isAdvisorQuietingEnabled()`:

1. `const quiet = await learnQuiet(supabaseServer, user.id, now, { runsFor: insight.detector_id })` (the one interpreter, [§2.3](#23-the-quiet-part-sb-3)).
2. If the quiet read is `ok`, the type is not effective-quiet, and `quiet.runByType[type] >= 3`: `quietRepo.startSpell(user.id, type, insight.id, quiet.runEndsAt[type], now)` (WR-2: `run_from` is the database time of the triggering press).
3. If `started`, audit `BOS_ADVISOR_QUIET_STARTED` (non-blocking) and answer `{ status, askQuiet: true, recommendationType: type }`.
4. Any failure in 1 to 3 is logged once and the press answers as today, with no `askQuiet` (fails open: nothing is hidden the owner did not agree to).

With the flag off, steps 1 to 3 do not run: nothing is read and nothing is written at the press.

WR-13, as a comment in the route: `updateStatus` discards `logHistory`'s error, so a failed history write means the run read misses that press. No spell is started, which is the conservative direction. B-5 does not change `updateStatus` beyond checking the update's own result.

**Answer (same POST).** `actionSchema.action` gains `'quiet_answer'`, with `quietAnswer: z.enum(['not_relevant', 'not_now'])` required for it (a `superRefine`, so the existing actions' shape is unchanged). Order: auth (401) → Zod (400) → `findById(insightId, user.id)` (404, no write) → flag off (409 `quieting_off`) → `quietRepo.answer(user.id, insight.detector_id, answer, now)` → `answered === false` answers 409 `no_open_question` → audit `BOS_ADVISOR_QUIET_ANSWERED` (non-blocking) → `{ success: true, data: { state, hiddenUntil } }`.

**Undo (sibling route `POST /api/business-os/insights/quiet`, `new-api-route` skill).** Body `{ recommendationType }`, Zod `z.string().min(1).max(200).regex(/^[a-z0-9_:]+$/)`. Order: auth (401) → Zod (400) → `quietRepo.showAgain(user.id, type, now)` → `found === false` answers **404 with no write** (the SB-2 reading of the cross-tenant acceptance line: a type the caller has no quiet state for) → audit `BOS_ADVISOR_QUIET_UNDONE` (non-blocking) → `{ success: true }`. Undo works with the flag on or off: it can only un-hide. Pino with `correlationId`; production errors carry no details.

Why a sibling route rather than a second shape in the same POST: every existing action is keyed on a uuid `insightId` that is looked up first; a type-keyed action would make the schema a discriminated union and move the ownership check into one branch. A separate route keeps "look up the owner's row first" as the first statement in both. SA rules (W-Q3).

### 2.3 The `quiet` part (SB-3)

`attention.ts` stays the one interpreter. It gains an injected reader and one exported helper:

```typescript
// lib/business-os/insight/learn/types.ts
export type QuietStateValue = 'quiet_not_now' | 'quiet_not_relevant' | 'quiet_unanswered';

export interface QuietType {
  recommendationType: string;
  state: QuietStateValue;
  /** ISO; null with `quiet_not_relevant` means until the owner brings it back. */
  hiddenUntil: string | null;
  /** The card that triggered the spell, for the owner-view fallback title. */
  insightId: string | null;
}

export interface QuietPart extends PartRead {
  /** Effective quiet types at `now`. Null when the quiet state was unreadable. */
  active: QuietType[] | null;
  /**
   * Per ADVISOR type, the negative run counted only over reactions after that
   * type's `run_from` (the whole 90-day window when it has no row, OB-9).
   * Null when the history or the quiet state was unreadable, or when the caller
   * asked for no runs.
   */
  runByType: Record<string, number> | null;
  /**
   * WR-2: per ADVISOR type, the `created_at` (database time, ISO) of the newest
   * reaction counted in `runByType`. The press passes it to `startSpell` as
   * `run_from`. Null exactly when `runByType` is null.
   */
  runEndsAt: Record<string, string> | null;
}

// AttentionPart gains: quiet?: QuietPart;
```

- `AttentionReaders` gains `quietState?: Pick<AdvisorQuietStateRepository, 'listForUser'>` with **no default** (WR-3): `learnAttention` computes the `quiet` part only when the reader is passed. `buildLearned.ts` stays unchanged and does not pass it, so the detect cron, chat and every other `buildBusinessState` caller never read the table, and `learned.attention.quiet` is absent from their state.
- When the reader is passed, `learnAttention` reads the quiet state beside the history (`Promise.all`) and returns `quiet`. Its own failure is its own (SA condition 3): an unreadable quiet state logs once at `error` and gives `quiet: { read: unreadable, active: null, runByType: null }`, while `byDetector`, `byType` and the ranking are unaffected. An unreadable history gives `runByType: null` but still returns `active`.
- `learnQuiet(supabase, userId, now, options)` is exported from the same file for the two request paths that need only this part (it passes the quiet reader explicitly; these are the only two callers, WR-3): the GET (`{ runs: false }`: reads only the quiet state, never the history, so a dashboard load costs one small read) and the press (`{ runsFor: type }`: reads the history through `listSince` too). Both call the same internal code `learnAttention` calls, so there is one place where quiet is decided.
- `negativeRun` in `byType` keeps its meaning exactly (Phase C and B2 read it). The run-after-`run_from` count is computed by the shared module's run rule over the same rows filtered by `created_at > run_from`.
- Advisor press rows stay `action`-only; `OwnerReactionRepository.logInsightAction` and its pinned test are untouched. Quiet-state rows are not reactions and never enter `byType`, `byDetector` or measure 3.

### 2.4 Shared module and the three guard updates (SB-4)

**New `lib/business-os/insight/learn/reactionMeaning.ts`** (pure: no repository, Supabase or logger import; a test pins the import list). Exports:

| Export | Moved from / meaning |
|---|---|
| `REACTIONS`, `type Reaction`, `ACTIONS`, `type Action` | `attention.ts` constants |
| `readRow(row)` | `attention.ts` `readRow` (the A1-R1 mapping: `acted`/`automated` → `approved`, `snoozed` → `dismissed` + `snoozed`, `viewed` → exposure) |
| `recommendationTypeOf(row)` | `recommendation_type ?? detector_id`, null when neither |
| `itemKindOf(row)` | S-5: `'held'` when `gap_id = 'held_for_approval'`, `'needs_you'` when `gap_id` set, `'advisor'` when `insight_id` set, else null |
| `isNeedsYouSend(row)` | S-4: `job_id` set and kind `needs_you` |
| `isNegative(reaction)`, `countRun(events, isMember)` | the negative and clean run rules (`statsByType` logic), so `negativeRun`, `cleanApprovedRun` and the run-after-`run_from` share one definition |
| `isCleanApproval(event)` | `approved`, with `no_draft` / `unknown` draft outcome counting as approved (A1-R9) |

`attention.ts` imports them and keeps its behaviour byte-for-byte on the existing tests (`statsByType` becomes a thin loop over the shared rules). `lib/business-os/learning-loop/weeklyMeasures.ts` imports the same exports.

**Guard updates:**

| Guard | Change |
|---|---|
| `lib/business-os/insight/learn/__tests__/oneReaderOfHistory.guard.test.ts` | Rule 2 unchanged (only `attention.ts` calls `listSince`). New rule 5: the B2 admin reader `listAdminReactionsForAccount` is called only from files under `app/api/admin/`. New rule 6: no file outside `learn/reactionMeaning.ts` maps a legacy action to a reaction (no second `case 'snoozed'` / `'acted'` / `'automated'` next to a reaction literal), with a fixture proving it can fail. New rule 7: `AdvisorQuietStateRepository.listForUser` is called only from `attention.ts` (one interpreter of quiet state too) |
| `lib/repositories/__tests__/adminReadMethods.guard.test.ts` | Each new admin read method ([§3.1](#31-admin-readers-b2-r10-sb-4)) pinned: exact column list, the account filter (or the documented all-accounts read for the tile), page size, and callers only under `app/api/admin/**`. Columns are counts and keys only: no `title`, `description`, `message`, `inputs`, `origin`, email or name |
| `lib/repositories/__tests__/rangeCap.source.guard.test.ts` | Stays green with no baseline change: every new read pages at 1,000 through a named `PAGE_SIZE = 1000`, and every paged reader errors at its ceiling rather than returning a partial list |

### 2.5 Roll-up order (SB-5)

New pure `lib/business-os/insight/visible/quietFilter.ts`:

```typescript
export function withoutQuiet<T extends { detector_id?: string | null }>(
  cards: T[],
  quietTypes: ReadonlySet<string>
): T[];
```

1. A card whose **own** `detector_id` is quiet is a candidate to drop; no other card is (a story `correlated_<patternId>` and its member detectors are separate types).
2. The visible set is built from the cards that are **not** quiet. A quiet parent is therefore absent from it, so its parts find no visible parent and stand on their own, exactly as roll-up already does when a parent is not on screen.
3. A quiet candidate is **kept** when `cardThisBelongsInside(card, visibleNotQuiet)` returns a parent: it is a line inside a parent the owner did not turn down, and dropping it would make the parent's figures not add up.
4. Everything else that is quiet is dropped from the response.

The GET applies it to `insights` and `correlatedInsights` (default path only, not `?status=`), and to My Day's pending list. `LiveDashboard.tsx` then rolls up the already filtered list unchanged. The filter is display-only: nothing in `app/api/cron/insight-detect/route.ts` reads it, so `resolveStaleInsights` and the fired list are untouched (INV-6, DB-4). A guard test (`quietIsDisplayOnly.guard`, extended by WR-3) asserts that `buildLearned.ts`, `DetectorEngine`, `app/api/cron/insight-detect/**` and the briefing files never import `quietFilter`, `learnQuiet` or `AdvisorQuietStateRepository`.

### 2.6 G-1 reason table (SB-6)

One audit row per run of `alertOwnerOfEmailEnquiry` that did not alert. New constant `AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT` (severity `info`, audience `bos` in `eventAudience.ts`, metadata description "An email enquiry alert to the owner was not sent; the reason only, no name, email or subject"). Written in the outer function after `alertOnce` returns or throws, awaited and non-blocking (`.catch` logs `{ err }` and never changes the outcome). `entityType: 'crm_contact'`; `entityId` = the contact id only when it parsed as a uuid and was read as this user's (`no_contact` and `access_denied` carry `null`); `details: { reason }` and nothing else. **WR-6:** the outer function cannot see what `alertOnce` had verified when it threw, so it passes `alertOnce` a small proof object (`{ ownedContactId: string | null }`) that `alertOnce` fills right after step 1 (the user-scoped `findById` found the contact). The outer function uses it for `entityId`: a throw after the ownership read (incl. after the claim) carries the contact id, so measure 6 can subtract it by contact; a throw before it carries null.

| Reason | Measure 6 class | Note |
|---|---|---|
| `disabled` | legitimate skip (out of denominator) | owner switched alerts off |
| `known_contact` | legitimate skip | person already known |
| `no_owner_email` | legitimate skip | nowhere to send |
| `already_alerted` | legitimate skip | reached by another door (website lead) |
| `no_enquiry` | not an enquiry (out, counted apart) | |
| `no_contact` | not an enquiry | |
| `access_denied` | not an enquiry | |
| `send_failed` | miss | claim released today, unchanged |
| `unreadable` | miss | |
| `claim_failed` | miss | |
| `threw` | miss | claim kept today (unchanged), so it is subtracted from the numerator by this row |

The class table lives once, in `lib/business-os/learning-loop/weeklyMeasures.ts` as `LEAD_ALERT_REASON_CLASS: Record<EmailEnquiryAlertReason, ...>`, typed against the exported union so a new reason fails to compile until it is classed. S3-8 (timeline honesty) is unchanged: no activity row is added or kept.

Archiving: the route reads `ArchiveRepository.getLatestCutoff('audit_trail')`; weeks that start before the cutoff show measure 6 as "not measured", never zero.

### 2.7 Interval resolver and lookback reads

**New `lib/business-os/jobs/minInterval.ts`** (moved from `preSendGate.ts`, behaviour unchanged):

```typescript
export type MeasuredInterval =
  | { kind: 'hours'; hours: number }      // `hours` and `sender_constant` jobs
  | { kind: 'once_per_entity' }           // booking_reminder, client_reply
  | { kind: 'excluded' };                 // owner_only, never_automatic

export async function measuredIntervalFor(jobId: JobId): Promise<MeasuredInterval>;
/** The gate's Postgres interval text, derived from `measuredIntervalFor` (one number). */
export async function minIntervalFor(jobId: JobId): Promise<string | null>;
```

`preSendGate.ts` imports `minIntervalFor` and keeps no local copy. The existing gate tests stay as they are; a new test asserts both functions agree for every `JOB_KEYS` entry, and a source test asserts `preSendGate.ts` defines no `minIntervalFor`. The unknown-constant branch keeps its fail-strict meaning (once per entity) and its log.

**Lookback reads for measure 5** (route and tile):

- `hours` jobs: one paged read of `pass` / `owner` rows with `send_failed_at` NULL from `windowStart - maxHours` (the largest interval among measured jobs) to `windowEnd`.
- `once_per_entity` jobs: for the entities of the later messages inside the window, earlier rows by `(job_id, entity_id)` with `created_at < windowStart`, chunked `.in('entity_id', chunk)` at 100 ids per query, never an unbounded range scan. Rows are then paired in memory on `(user_id, job_id, entity_id)` (WR-5), so the all-accounts reads of the tile never pair two businesses' messages.
- `excluded` jobs never enter the computation.

### 2.8 Push-surface list

| # | Surface | Path | Phase B |
|---|---|---|---|
| P-1 | Dashboard advisor carousel (incl. story cards) | `GET /api/business-os/insights` `data.insights`, `data.correlatedInsights` → `useInsights` → `LiveDashboard` → `InsightAdvisorCard` | filtered in the GET with `withoutQuiet` |
| P-2 | My Day "pending insights" and its counts | `AutonomousWorkFeed.getPendingInsights` inside the same GET | filtered with the same quiet set (passed in; the feed reads no quiet state itself) |
| P-3 | Daily briefing (in app) and the daily briefing email | `BriefingFactsService` → `BriefingNarrator` / `DailyBriefingDispatchService` | **no advisor lines exist** (E-2); nothing to filter. Guard: `lib/business-os/briefing/__tests__/briefingReadsNoAdvisorCards.guard.test.ts` fails if a briefing file starts reading `insights` without also importing the quiet part |
| P-4 | Weekly digest | `lib/business-os/insight/prioritizer/InsightPrioritizer.ts` `getDigestInsights` | dead code, no caller (E-3); not touched |
| P-5 | Health summary narrative (`createOrUpdateHealthSummary` from `findActive`, shown as the review on the dashboard) | `insight-detect` cron, `InsightRepository.correlateAndSummarize` | **not filtered** by default: it is a report of the business's state written by the detect run, and the detect run must not read quiet state (SB-5 display-only). See W-Q5 |
| Pull | Chat, reports pages, `?status=` lists | | never filtered (B1-R5: a quiet type is still answered when asked) |

The quiet state is read once per GET (one `listForUser`), never per card. **WR-3:** the detect cron, chat and the briefing never read it (`buildLearned.ts` does not pass the reader), so SA condition 4 is moot.

### 2.9 Flag and its env-change record

- **Reader:** `isAdvisorQuietingEnabled()` in `lib/utils/featureFlags.ts`, `parseBooleanFlag(process.env.ADVISOR_QUIETING_ENABLED, false)`. Server-only (no `NEXT_PUBLIC_`), so Vercel needs no client build flag; the client learns the state from the GET's `quiet.enabled`. Documented in `docs/feature_flags.md`.
- **Platform-wide only (OB-4):** no account list, no per-account switch, no pilot key. A source guard (B-5) asserts no file reads a `learning_loop_pilot` key, and that the quiet paths' only switch is this reader.
- **Off means:** no read at the press, no spell write, no GET filter, `quiet.enabled: false`; `negativeRun` is still computed (B1-R12).
- **Switch-on:** only after the B-6 deploy is Ready (SB-9), one `env-change-protocol` record (ENV-B4 in [§13](#13-post-deploy-and-env-steps-consolidated)), the same moment for every account. Its date is the env-change record, not a stored value.

---

## 3. Shared design

### 3.1 Admin readers (B2-R10, SB-4)

Every method below is marked in its JSDoc as **unscoped by design, admin only**, takes the admin-selected `accountId` (the tile's one method takes none), pages at `PAGE_SIZE = 1000` with `.range` and an `id` tie-break, stops at a stated ceiling, and returns an **error** at the ceiling (never "newest rows only"). Logs carry `accountId` and counts only.

| Repository | Method | Columns | Ceiling |
|---|---|---|---|
| `OwnerReactionRepository` | `listAdminReactionsForAccount(accountId, { since, until })` | `id, created_at, reaction, action, sub_reason, recommendation_type, detector_id, insight_id, gap_id, job_id, draft_outcome, exposure_day, surface` | 20 pages |
| `ClientSendDecisionRepository` | `listAdminDecisionsForAccount(accountId, { since, until })` | `id, created_at, job_id, entity_id, sender, decision, reasons, hold_status, resolved_at, send_failed_at` | 20 pages |
| `ClientSendDecisionRepository` | `listAdminEarlierMessagesForEntities(accountId \| null, jobId, entityIds, before)` | `id, user_id, created_at, job_id, entity_id, sender, decision, send_failed_at` | chunks of 100 ids, each chunk paged, 20 pages total |
| `ClientSendDecisionRepository` | `listAdminMessagesAllAccountsInWindow({ since, until })` (the tile; the only all-accounts read, B2-R10) | `id, user_id, created_at, job_id, entity_id, sender, decision, reasons, send_failed_at` | 20 pages; at the ceiling the tile is inexact (amber, C-18) |
| `CRMActivityRepository` | `listAdminEnquiryActivitiesForAccount(accountId, { since, until })` | `id, contact_id, activity_type, created_at`, `activity_type in ('enquiry_received', 'lead_alert_sent')` | 20 pages |
| `CRMContactRepository` | `listAdminContactIdsWithTag(accountId, tag, contactIds)` | `id` only, `.contains('tags', [tag])`, chunked `.in('id', ...)` | chunks of 100 |
| `AuditTrailRepository` | `listAdminLeadAlertNotSentForAccount(accountId, { since, until })` | `id, created_at, entity_id, details->>reason` (the reason only) | 20 pages |

### 3.2 Week range (B2-R5)

Pure `lib/business-os/learning-loop/weekRange.ts`: `resolveWeeks({ weeks } | { from }, now)` returns `{ weeks: Array<{ start, end, label }>, thisWeekSoFar: { start, end } }`. `weeks` (default 12): complete UTC weeks, Monday 00:00 to Monday 00:00, ending with the last complete week, plus "this week so far". `from`: 7-day blocks starting at `from` 00:00 UTC, up to today, at most 12 (the **first** 12 blocks from that date, so "week 2, 6, 12 from the pilot start" reads directly; W-Q6); the last block may be partial and is labelled so. The purpose line states the exposure-day edge (W-Q10, business-local days).

### 3.3 Range control: why not `DatePresets`

`app/admin/components/layout/DatePresets.tsx` offers Today, 7 days, 30 days, This month and a From/To Custom row; its presets are day-based and Custom needs both dates. The section needs "Last 4 / 8 / 12 weeks" aligned to Monday and a single "From" date. Using `extras` would still show the four day presets, which would ask the route for windows it refuses. So the section has its own small control (three buttons and one date input) that reuses the DatePresets button classes and the "label row, then control" layout (L-4a), and `adminWindow.ts` is not used. The chosen range is component state only (not saved, B2-R5).

### 3.4 Counted since (B2-R8)

Code constants in `lib/business-os/learning-loop/countedSince.ts`, each citing its PR (E-11). Dates are the merge day; DO confirms each against the Vercel production deploy's Ready time before B-1 merges and corrects the constant if a deploy landed a day later.

| Source | Counted since | PR |
|---|---|---|
| Needs-you reactions and exposures (measures 1 to 3, items shown) | 2026-12-08 | #768 (slice 6) |
| Held-item reactions (measures 1 to 3) | 2026-12-08 | #771 (slice 7) |
| Needs-you `expired` for `enquiry_unanswered` (measure 3) | 2026-12-08 | #771 (slice 7, C7-2) |
| Advisor reactions (measure 3) | none needed (legacy rows since 2026-09) | |
| Gate decisions, money and quote jobs (measure 5) | 2026-12-08 | #767 (5a) |
| Gate decisions, every other job (measure 5) | 2026-12-08 | #768 (5b) |
| Holds with a reason (measure 4) | 2026-12-08 | #772 (slice 8: first slice that can hold) |
| Lead alert claim (measure 6 numerator) | 2026-12-08 | #764 (slice 3) |
| G-1 non-alert records (measure 6) | the B-0 deploy date | set in B-1 from the B-0 merge record |

### 3.5 Tenant isolation (`tenant-isolation-guard`)

| Path | Caller-supplied id | Check before any write |
|---|---|---|
| POST insights `dismiss` / `snooze` → `startSpell` | `insightId` | `findById(insightId, user.id)` (existing first step); the type comes from the found row, never the body |
| POST insights `quiet_answer` | `insightId` | same |
| POST insights/quiet (undo) | `recommendationType` | only rows `.eq('user_id', user.id)` can match; none found answers 404 with no write |
| B2 route | `accountId` | admin gate first; read-only |
| Detect cron | none | none: it never reads quiet state (WR-3) |

### 3.6 Rules held in every slice

- No test reaches the network (G8, `tests/jest-no-network.ts`): unit tests mock `@/lib/supabaseServer` and inject readers; route tests mock the repositories.
- Audit writes are non-blocking: `.catch(err => logger.error({ err }, ...))`.
- No money is read or shown in B2 (B2-R12); no client name, email, message text or `insights.title` in any admin response (B2-R13, sharpened).
- Every user-facing string in en, he, es; Hebrew gender-neutral; no em dash (the approved 5.3 copy, OB-8). Admin copy is English and also has no em dash.
- Verification on fixtures or the designated test account; never the chat eval account (localhost runs against production).
- `business-os-entitlements`: only B-1's route imports `lib/business-os/entitlements/adminOps` (`isBusinessOsTenant`). `npm run test:bos-entitlements` runs before B-1 is handed to SA, and after B-4 (its suite includes `descriptors.invariant`, `businessOwnedTables` and the migration tests).

---

## 4. Slice overview

| # | Slice | Proposed branch | Size | Migration | Env change |
|---|---|---|---|---|---|
| B-0 | Data gaps: G-1 audit, G-5 guard | `feature/learning-loop-b0-data-gaps` | 🟢 S | none | none |
| B-1 | Shared module, interval resolver, admin readers, measures route | `feature/learning-loop-b1-measures-route` | 🔴 L | none | DO confirms the counted-since deploy dates (read) |
| B-2 | Drawer section with the range control | `feature/learning-loop-b2-drawer-section` | 🟡 M | none | none |
| B-3 | Health tile "Double contact" | `feature/learning-loop-b3-double-contact-tile` | 🟡 M | none | none |
| B-4 | Quiet-state table, repository, `quiet` part, flag reader (off) | `feature/learning-loop-b4-quiet-state` | 🟡 M | **20261152** (table), **20261153** (generated cleanup) | 20261152 before merge; 20261153 right after the deploy is Ready; confirm the flag is absent |
| B-5 | Press-time spell, question, answer, push-surface filter | `feature/learning-loop-b5-quiet-question` | 🔴 L | none | none (flag stays off) |
| B-6 | Footer, hidden list, Show again, undo route | `feature/learning-loop-b6-hidden-list` | 🟡 M | none | switch the flag on platform-wide **after this deploy is Ready** |

Order: B-0 → B-1 → (B-2 and B-3 may run in parallel; both depend on B-1) → B-4 → B-5 → B-6. Every slice starts from `main` with the previous one merged.

---

## 5. Migration reservations

Next free number checked on 2026-12-08: highest in `supabase/migrations/` and on `origin/main` is `20261150`; no remote branch and no `supabase/held/` file uses `20261151` or `20261152`. **Superseded at the B-0 code review (see the note below): B-4 uses `20261152` (table) and `20261153` (generated cleanup).**

> ⚠️ **Collision found at B-0, settled at the SA code review of B-0 (2026-12-08):** `docs/workplans/RETIRED_CLAUDE_MODELS_WORKPLAN.md` (PR #769, merged) renumbered its slice 3 migration to **`20261151`** (`20261151_retired_claude_model_rows.sql`, "separate package, not in either commit"), so it is on no branch yet but is claimed. **B-4 therefore moves to `20261152` (table, `20261152_advisor_quiet_state.sql`) and `20261153` (generated cleanup, `20261153_operator_test_account_cleanup_advisor_quiet_state.sql`, the generator's `FUNCTION_MIGRATION`)**; every forward reference in this workplan (§2.1, §4, this section, B-4, §13 ENV-B1/ENV-B2, §14 W-Q1, §15 tasks 4.1/4.6, §16) now carries the new numbers. The SA Workplan Review and the Change History keep the numbers as they were recorded that day. TL records `20261152` and `20261153` in the coordination file before B-4 starts, and B-4's kickoff re-checks both are still free on `origin/main`, every remote branch and `supabase/held/`. B-0 has no migration, so nothing in B-0 depends on it. Each file is `<number>_<slug>.sql`, eight digits, unique (`migrationNumberUnique.guard.test.ts`), one `BEGIN; ... COMMIT;`, with a header naming timing, order guard, pre-check, checker and rollback.

| Number | File | Rollback | Pre-check | Checker | Timing (`supabase-ops` §4) |
|---|---|---|---|---|---|
| 20261152 | `20261152_advisor_quiet_state.sql` | `supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql`: drop policy, drop table. Header wording (WR-8): "Before ENV-B4 the table is empty. After ENV-B4: **no known undo for data**. Dropping the table discards owners' Not relevant answers (their cards return, which is the fail-open direction). Switch the flag off (ENV-B4 rollback) before any table rollback." | `scripts/precheck-advisor-quiet-state.sql`: table absent; `public.insights`, `public.business_profiles` and `auth.users` present; `business_profiles.user_id` unique (the FK target); no function or policy of that name | `scripts/check-advisor-quiet-state-migration.sql`: table and columns with types and nullability; the four CHECKs; UNIQUE `(user_id, recommendation_type)`; both FKs with their `ON DELETE`; RLS enabled; exactly one policy, `SELECT`, `authenticated`; no write grant to `anon` / `authenticated`; `service_role` has all; no `SECURITY DEFINER` function created. Rows fail before the apply (proved first) | Additive; the deployed code never names the table → **before merge**, after SA code review and the user's diff approval |
| 20261153 | `20261153_operator_test_account_cleanup_advisor_quiet_state.sql` (generated by `scripts/generate-test-account-cleanup-sql.ts`, chained on 20261148) | generated: `supabase/SQL Scripts/20261153_operator_test_account_cleanup_advisor_quiet_state_rollback.sql` restores 20261148's function | `scripts/precheck-test-account-cleanup-advisor-quiet-state.sql`: 20261148's version stamp live; 20261152's table present (the generator's apply-order refusal also enforces it) | `scripts/check-test-account-cleanup-advisor-quiet-state-migration.sql`: version stamp, the table in step A, both FKs in the review | After 20261152, **right after the B-4 deploy is Ready, in the same sitting** (SA ruling W-Q14, as 20261146 / 20261148) |

**Migration text test:** `supabase/migrations/__tests__/advisor-quiet-state.migration.test.ts` (the 20261145 test's shape): single transaction, `IF NOT EXISTS` guards, the CHECK texts, the RLS block, the revokes, no `SECURITY DEFINER` text anywhere, LF line endings, paste-safe (no `into` in prose).

---

## 6. Slice B-0: data gaps for §12

**Goal.** Measure 6 can be computed honestly; the G-5 risk acceptance is held by a guard.

**Requirement ids.** G-1 (SB-6), G-5 (SB-8).

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts` | after the outcome (incl. `threw`), when `alerted === false`, one awaited non-blocking audit row ([§2.6](#26-g-1-reason-table-sb-6)); WR-6: `alertOnce` fills a proof object after the ownership read, and the outer function names the contact only from it |
| `lib/audit/events.ts` | `BOS_LEAD_ALERT_NOT_SENT` and its `EVENT_METADATA` entry |
| `lib/audit/eventAudience.ts` | `[AUDIT_EVENTS.BOS_LEAD_ALERT_NOT_SENT]: 'bos'` |
| `lib/audit/filterOptions.ts` | (found at implementation) `BOS_LEAD_ALERT_` group rule, label "Business OS Lead Alerts"; without it `filterOptions.test.ts` fails on a fallback group called "Bos" |
| `lib/audit/__tests__/eventAudience.test.ts` | the pinned split moves to 90 Business OS, 257 total, with a dated comment |
| `lib/business-os/bizql/mutate/__tests__/alertOwnerOfEnquiry.test.ts` | mocks `AuditTrailService` so it reaches no network (G8); assertions unchanged |

**New files.** `lib/business-os/insight/__tests__/noPerInsightDelete.guard.test.ts` (SB-8: no `.from('insights')` chain reaching `.delete(` in `lib/`, `app/`, `components/`, `hooks/` outside `lib/business-os/purge/`; constant-table form caught; comments stripped; fixtures prove it can fail). **WR-10:** the guard works on each query chain, not the whole file: a chain runs from its `.from(` to the end of its statement (`;` at its own depth, a closing bracket of the enclosing expression, or the next `.from(` at its own depth). True-negative fixture: `.from('insights')` in one chain and `.from('insight_automations').delete()` in another passes, and the real `lib/business-os/insight/automation/AutomationManager.ts` (which is that file today) is asserted to pass; `lib/business-os/leads/__tests__/alertNotSentIsAudited.test.ts`.

**Tests.** Each of the 11 reasons writes exactly one audit row with `details` equal to `{ reason }` only; an alerted run writes none; a rejected audit write does not change the outcome or throw; `threw` still keeps the claim (S3-8 pinned); no name, email or subject in the payload; supabase and the audit service mocked (G8). WR-6: a throw after the claim carries the contact id; a throw before the ownership read carries null.

**Guards affected.** `no-deletion-paths.guard.test.ts` (unchanged scope; the new guard is narrower and separate); `lib/audit/__tests__/eventAudience.test.ts` (new event has an audience); `lib/business-os/leads/__tests__/anEmailEnquiryIsTheOwners.guard.test.ts` (must stay green).

**Migration / env.** None.

**Acceptance (QA).** One fixture enquiry per reason → one `BOS_LEAD_ALERT_NOT_SENT` row with that reason and no personal fields; an alerted enquiry → none; the activity timeline is unchanged.

---

## 7. Slice B-1: measures route

**Goal.** `GET /api/admin/business-os/accounts/[accountId]/learning-loop` returns the six measures per week for one business, from stored rows, through one shared interpretation.

**Requirement ids.** B2-R1, B2-R2, B2-R5 to B2-R14, OQ-B5 (SB-4), measure definitions 6.3 with S-4 and S-5, SB-6 archive cutoff.

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/insight/learn/attention.ts` | import the shared rules from `reactionMeaning.ts`; behaviour unchanged |
| `lib/business-os/jobs/preSendGate.ts` | import `minIntervalFor` from `minInterval.ts`; local copy removed |
| `lib/repositories/OwnerReactionRepository.ts`, `ClientSendDecisionRepository.ts`, `CRMActivityRepository.ts`, `CRMContactRepository.ts`, `AuditTrailRepository.ts` | the admin readers in [§3.1](#31-admin-readers-b2-r10-sb-4) (the tile's all-accounts method lands in B-3) |
| `lib/repositories/types.ts` | row types for the readers |
| `lib/business-os/entitlements/__tests__/enforcementPoints.test.ts` | `KNOWN_NON_GATE_IMPORTERS` entry for the new route, symbols `['isBusinessOsTenant']`, with its reason |
| `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` | register row for `business-os/accounts/[accountId]/learning-loop#GET`, census re-counted from disk, Change History row |

**New files.** `lib/business-os/insight/learn/reactionMeaning.ts`; `lib/business-os/jobs/minInterval.ts`; `lib/business-os/learning-loop/weekRange.ts`, `weeklyMeasures.ts` (rows in, per-week figures out: each measure `{ status: 'ok', numerator, denominator, rate | null, perType? } | { status: 'error' } | { status: 'not_measured' }`), `doubleContact.ts` (pairs, owner repeats, doubles prevented), `countedSince.ts`; the route `app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts` (`new-api-route` skill; `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`).

**Route order (B2-R2).** `requireAdmin` (first statement) → Zod: `accountId` uuid, query `z.object({ weeks: z.coerce.number().int().min(1).max(12).optional(), from: isoDate.optional() }).refine(not both)`, `from` not in the future and a real date (400 `invalid_account_id` / `invalid_range`) → `isPlatformAccount` (409 `platform_account`) → `isBusinessOsTenant` (500 `tenant_check_failed` / 404 `not_a_business_os_account`) → reads in parallel → one failed read becomes `{ status: 'error' }` for the measures that need it → `{ success: true, data: { range, weeks, thisWeekSoFar, countedSince, measures } }`. Response labels are static type ids (detector ids, `<job>:<sender>`, job ids); never `insights.title`.

**Tests.**
- Route integration (mocked repositories): 401 signed out, 403 non-admin, before any read (the CI admin guard green); 400 for both params, `weeks` 0 and 13, a malformed and a future `from`; 409; 404; 500 on tenant check failure; happy path shape; one reader failing gives only its measures `error`; the repositories receive read methods only (no write method is ever called).
- `weeklyMeasures` unit: a hand-counted fixture per measure per week, incl. a week with denominator 0 ("no data", `rate: null`); measure 1 counts `no_draft` / `unknown` as approved; measure 3 splits by item kind (legacy advisor row with null `surface` counts as advisor; aged-out `system` row counts as Needs-you) and ignores exposures; measure 4 excludes live holds and `superseded`, splits by reason with a two-reason hold under each; measure 6 classes per SB-6, `threw` subtracted from the numerator, weeks before the archive cutoff `not_measured`.
- `doubleContact` unit (WR-5: pairs on `(user_id, job_id, entity_id)`, never `(job_id, entity_id)` alone): the same `entity_id` and job under two accounts inside the interval counts 0; two automatic messages inside the interval count 1; owner after automatic counts as an owner repeat only; `send_failed_at` rows ignored; `excluded` jobs ignored; once-per-entity with the earlier row before the window still counts; `refuse duplicate_within:<job>` rows counted as "doubles prevented".
- `weekRange` unit: Monday alignment, the partial week, `from` blocks capped at 12, a `from` inside the current week.
- `minInterval` unit: agreement with the gate text for every `JOB_KEYS` entry.
- `reactionMeaning` unit plus the pure-imports pin.

**Guards affected.** `oneReaderOfHistory.guard.test.ts` (rules 5 and 6, [§2.4](#24-shared-module-and-the-three-guard-updates-sb-4)); `adminReadMethods.guard.test.ts` (new methods pinned); `rangeCap.source.guard.test.ts` (green, no baseline change); `lib/admin/__tests__/admin-authz-surface.guard.test.ts` (new handler gated from birth); `enforcementPoints.test.ts` (importer entry); the slice 5 gate tests (unchanged behaviour after the move).

**Env.** DO confirms the counted-since dates (read only) before merge.

**Acceptance (QA).** The 6.5 route lines: 401 / 403 before any read; 400 / 409 / 404; six measures equal a hand count on a fixture account; one unreadable source affects only its measures; no write method called.

---

## 8. Slice B-2: drawer section

**Goal.** A closed-by-default "Learning loop measures" section in the Businesses drawer, for any Business OS business.

**Requirement ids.** 6.1 placement, B2-R4, B2-R5, B2-R6, B2-R7, B2-R13, B2-R14, the Admin Layout Standard.

**Files to modify.** `app/admin/users/components/BusinessOsPanel.tsx` (one `Fold` hosting the section, below the existing blocks).

**New files.** `app/admin/users/components/LearningLoopMeasuresSection.tsx`: reads the route only when opened (`readAdminResponse` / `readJsonBody`), `AdminStates` for loading, error and empty, `DrawerBox` + `PartPurpose` (purpose line: what is counted, UTC weeks, the business-local exposure edge, G-3 "no advisor rate per week", G-4 "shown, no reaction recorded"), the range control ([§3.3](#33-range-control-why-not-datepresets)), one row per week with each measure's n shown, "no data" at denominator 0, "this week so far" apart, "counted since" per measure, per-type detail for measures 1 and 2 behind `ShowMoreList`, "items shown" as context (B2-R14). Weeks labelled with UTC dates through `formatUtcDate`. An error-copy table complete for every route code: `invalid_account_id`, `invalid_range`, `platform_account`, `tenant_check_failed`, `not_a_business_os_account`, plus 401, 403 and 500.

**Tests.** `app/admin/users/__tests__/LearningLoopMeasuresSection.render.test.tsx` (WR-11: beside `businessOsPanel.render.test.tsx`, not a new `components/__tests__/` folder): closed by default and no fetch until opened; default 12 weeks; 4 / 8 / From re-read and nothing else changes; "no data" at 0; one measure in error while others render; no money figure, no client name, no message text rendered (fixture carries none and the component has no field for them); no "pilot" text and no checkpoint marks; every route error code has copy (WR-11: checked in the `summaryErrors.contract.test.ts` pattern, reading the route source for `error: '...'` literals and comparing). Nav test: `AdminSidebar.tsx` unchanged; no link to `/admin/learning-system` anywhere in the section.

**Guards affected.** Admin layout tests (`AdminStates`, `readAdminResponse`), the sidebar nav test, a source guard that the section contains no `learning_loop_pilot` and no `/admin/learning-system`.

**Migration / env.** None.

**Acceptance (QA).** The 6.5 drawer lines; manual check on the designated test account in the deployed preview.

---

## 9. Slice B-3: Health tile

**Goal.** "Double contact" tile on `/admin`, across all businesses, red at 1 or more in 7 days.

**Requirement ids.** B2-R3, OB-7, Health rules C-10R, C-11, C-18, C-19.

**Files to modify**

| File | Change |
|---|---|
| `lib/admin/health/healthTypes.ts` | `HealthTileId` gains `'learning_loop_double_contact'` |
| `lib/admin/health/rules.ts` | `DoubleContactMetric = 'doubleContact7d' \| 'doubleContact24h'`, labels (count), `TILE_VOCABULARY` entry, rule: `doubleContact7d` at least 1 → red, description "A client was contacted twice for the same thing in the last 7 days" (no "OK", no em dash) |
| `lib/admin/health/evaluateHealth.ts` | the tile in `GREEN_ELIGIBLE` (complete and exact read only) and in the lower-bound set (inexact at the ceiling → amber, C-18); unreadable → `unavailable` ("Could not check just now"); `colourTile` wiring |
| `app/api/admin/health-summary/route.ts` | one more read: `listAdminMessagesAllAccountsInWindow` for 7 days plus the largest interval, the once-per-entity lookback through `listAdminEarlierMessagesForEntities(null, ...)`, `doubleContact.ts` for the counts; failure isolated to this tile |
| `app/admin/components/health/HealthGrid.tsx` | only if the grid lists tiles explicitly (Dev confirms; expected data-driven) |
| `lib/repositories/ClientSendDecisionRepository.ts` | `listAdminMessagesAllAccountsInWindow`; `listAdminEarlierMessagesForEntities` accepts `null` for all accounts |

**Tests.** `lib/admin/health/__tests__/doubleContactTile.test.ts`: 0 exact → green; 1 → red; ceiling reached → amber with the lower-bound headline; read failed → unavailable. `rules.config.test.ts` (priorities ascending and unique, the tile names only its own metrics). Route test: the tile counts across two fixture accounts; WR-5: the same `entity_id` and job under two accounts inside the interval counts 0 (pairing is on `(user_id, job_id, entity_id)`); a `send_failed_at` row and an owner repeat do not count; 401 / 403 unchanged.

**Guards affected.** `adminReadMethods.guard.test.ts` (the all-accounts method pinned, callers `app/api/admin/health-summary/route.ts` only); `rangeCap.source.guard.test.ts`; `m5WordingOnly.pin.test.ts` and `evaluateHealth.test.ts` (tile count changes, updated deliberately); `enforcementPoints.test.ts` (the health route's importer entry is unchanged: it still imports only `getEntitlementModeSetting`).

**Migration / env.** None. A new metric is code: this slice's code review is SA's C-11 review of the tile.

**Acceptance (QA).** The 6.5 double-contact lines; the tile is red on a fixture with two automatic messages inside the interval and green on a clean fixture.

---

## 10. Slice B-4: quiet state, no UI

**Goal.** Quiet state can be stored and read through the one interpreter; nothing an owner sees changes.

**Requirement ids.** SB-1, SB-3, B1-R3, B1-R7, B1-R8 (storage), B1-R12 (reader, off), OB-9.

**Files to modify**

| File | Change |
|---|---|
| `lib/business-os/insight/learn/types.ts` | `QuietType`, `QuietPart`, `AttentionPart.quiet?` ([§2.3](#23-the-quiet-part-sb-3)) |
| `lib/business-os/insight/learn/attention.ts` | `quietState` reader, `quiet` part, exported `learnQuiet`, run after `run_from` through the shared rule |
| `lib/utils/featureFlags.ts` | `isAdvisorQuietingEnabled()` (absent = off) |
| `docs/feature_flags.md` | the flag row |
| `lib/business-os/purge/descriptors.ts`, `lib/business-os/businessOwnedTables.ts`, `supabase/migrations/20260916_business_data_ownership.sql` | registrations ([§2.1](#21-quiet-state-table-rls-and-the-registrations-sb-1)) |
| `lib/business-os/data-export/__tests__/exportClassification.test.ts`, `lib/business-os/purge/__tests__/classification-baseline.json` | +1 excluded table |
| `scripts/generate-test-account-cleanup-sql.ts` | FK review rows, the 20261153 bump, regenerated outputs |
| `lib/repositories/__tests__/oneWriterPerStore.guard.test.ts` | `advisor_quiet_state: 'lib/repositories/AdvisorQuietStateRepository.ts'` in `STORES` |

**New files.** Migration 20261152, its rollback, pre-check, checker and text test; the generated 20261153 set with its pre-check and checker; `lib/repositories/AdvisorQuietStateRepository.ts`; `lib/repositories/__tests__/AdvisorQuietStateRepository.test.ts`; `lib/business-os/insight/learn/__tests__/quietPart.test.ts`.

**Tests.**
- Repository (mocked client): every query carries `.eq('user_id', userId)`; `startSpell` inserts first and takes the update path only on `23505`, updates only a non-effective row and reports `started: false` for an effective one; WR-1: the call shape is pinned (no `.or()` and no `.select()` on any update, `{ count: 'exact' }`, `started = count === 1`); `answer` only from `quiet_unanswered`; `showAgain` sets `shown`, NULL, `run_from`; no delete method exists; errors returned, never swallowed.
- `quietPart`: WR-2: `runEndsAt` is the `created_at` of the newest counted reaction, and a triggering row whose `created_at` is later than the app's `now` is not counted after the spell (`run_from = runEndsAt`); WR-3: with no `quietState` reader passed, `quiet` is absent and the table is not read; effective quiet at `now` (not-now future → quiet; not-now past → not quiet; not-relevant NULL → quiet at day 100, past the 90-day window); run counts only reactions after `run_from`; with no row the whole window counts (OB-9); exposures neither count nor break; an `approved` between dismissals resets; an unreadable quiet read logs once at `error`, `active: null`, and `byType` is unchanged; an unreadable history keeps `active`.
- The existing `attention` tests unchanged and green.
- Generator: `scripts/__tests__/testAccountCleanupSql.test.ts` (committed SQL equals regenerated), `testAccountCleanupInboundFk.guard.test.ts`.

**Guards affected.** `supabase/__tests__/security-definer-surface.guard.test.ts` (scans the new migration; it defines no definer function, so no new allow-list entry); `scripts/__tests__/inventory-security-definer-functions.test.ts` (unchanged count); `lib/business-os/purge/__tests__/no-deletion-paths.guard.test.ts` (imports the generator's `MIGRATION_FILE` / `PREVIOUS_MIGRATION_FILE`, so it follows the bump; the repository adds no delete primitive); `descriptors.invariant.test.ts`; `businessOwnedTables.test.ts`; `exportClassification.test.ts`; `oneReaderOfHistory.guard.test.ts` (rule 7); `oneWriterPerStore.guard.test.ts`; `rangeCap.source.guard.test.ts`; `migrationNumberUnique.guard.test.ts`.

**Migration.** 20261152 before merge (ENV-B1); 20261153 right after the deploy is Ready (ENV-B2). `npm run test:bos-entitlements` before handover.

**Env.** ENV-B3: confirm `ADVISOR_QUIETING_ENABLED` is absent in Vercel production and preview (read).

**Acceptance (QA).** Checker all rows `ok` after the apply and failing before; with the flag absent, an owner's dashboard response is byte-identical before and after (fixture); `learned.attention.quiet` **absent** from the detect cron's state (WR-3: `buildLearned.ts` does not pass the reader).

---

## 11. Slice B-5: question and filter

**Goal.** The third Dismiss or Not now starts a spell and asks once; quiet types leave every advisor push surface. Flag still off in production.

**Requirement ids.** B1-R1 to B1-R6, B1-R10, B1-R11, B1-R12, B1-R13, SB-2, SB-5, OB-1 to OB-3, OB-6, OB-8; SA conditions 2 and 3.

**Files to modify**

| File | Change |
|---|---|
| `app/api/business-os/insights/route.ts` | POST `dismiss` / `snooze`: check the write's `error`, then the press-time spell ([§2.2](#22-press-time-spell-answer-and-undo-sb-2)), `run_from` from `learnQuiet`'s `runEndsAt` (WR-2), and the WR-13 comment on `updateStatus`; `quiet_answer` action; GET: when on, `learnQuiet({ runs: false })` once, `withoutQuiet` on `insights` and `correlatedInsights` (default path only), the quiet set into My Day, and `quiet: { enabled, types }` in the response (`enabled: false` and `types: []` when off). Over-fetch: the default path asks `findActive` for `limit + activeQuietCount` (capped at 50) so a quiet type does not shrink the carousel |
| `lib/business-os/insight/reporting/AutonomousWorkFeed.ts` | `getMyDayData(userId, { excludeTypes })` filters the pending list and its counts; reads no quiet state itself. WR-4: the exclusion is **in memory**, after the existing read in `getPendingInsights`, on the raw row's `detector_id` and before mapping, beside the `handled_by` filter. No clause is added to its direct `supabase.from('insights')` query (a flagged deprecated path, not extended) |
| `hooks/useInsights.ts` | carries `quiet` from the response; `runAction` sets a `quietPrompt` state (`{ insightId, recommendationType }`) when a press answers `askQuiet`; `answerQuiet(insightId, answer)` |
| `components/business-os/insight/LiveDashboard.tsx` | passes `quietPrompt` and `answerQuiet` to the card (no logic change) |
| `components/business-os/insight/InsightAdvisorCard.tsx` | the question after the press that started the spell: title and question copy, exactly two buttons (Not relevant, Not now), closing without an answer leaves it unanswered (already stored as such, so nothing is sent); the done line per answer; the error line on a failed answer, and nothing hidden on a failure; keyboard reachable, focus moved to the question, labelled |
| `lib/business-os/translations/{en,he,es}.ts` | the approved 5.3 keys used here: `insights.quiet.prompt.title`, `.prompt.question`, `.answer.notRelevant`, `.answer.notNow`, `.done.notNow`, `.done.notRelevant`, `.error` |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts` | `BOS_ADVISOR_QUIET_STARTED`, `BOS_ADVISOR_QUIET_ANSWERED` (ids and the type only; audience `bos`) |

**New files.** `lib/business-os/insight/visible/quietFilter.ts` and its test; `app/api/business-os/insights/__tests__/quietPress.test.ts`; `lib/business-os/insight/__tests__/quietNeverTouchesNeedsYou.guard.test.ts`; `lib/business-os/insight/__tests__/quietIsPlatformWide.guard.test.ts`; `lib/business-os/briefing/__tests__/briefingReadsNoAdvisorCards.guard.test.ts`; `lib/business-os/insight/__tests__/quietIsDisplayOnly.guard.test.ts`.

**Tests.**
- Route (mocked repositories and `learnQuiet`): third negative press → spell started with `run_from` = `runEndsAt[type]` (WR-2), `askQuiet: true`, one audit; an effective spell → no second spell, no `askQuiet`; `approved` between second and third → no spell; the quiet read failing → press succeeds, no `askQuiet`, one error log; flag off → `learnQuiet` and `startSpell` never called; `quiet_answer` with another user's insight id → 404 and no write; with no open question → 409; flag off → 409 `quieting_off`; 401 / 400.
- GET: flag off → no quiet read, response unchanged apart from `quiet.enabled: false`; on → quiet types removed, My Day filtered, quiet read once per request; quiet read failing → every card shown, one error log.
- `quietFilter`: SB-5 cases (own type only; story and member independent; quiet child inside a visible parent kept; quiet parent drops and its parts stand alone; nothing else touched).
- Guards: Needs-you files (`components/business-os/insight/NeedsYouCard.tsx`, `lib/business-os/gaps/**`, `app/api/business-os/gaps/**`, `app/api/business-os/held-sends/**`) never import `quietFilter`, `learnQuiet` or `AdvisorQuietStateRepository`, plus a unit test that three "Not now" on one Needs-you gap and three "Don't send" on one held type start nothing (OB-1); no `learning_loop_pilot` and no per-account switch near the quiet paths, only `isAdvisorQuietingEnabled` (OB-4); `buildLearned.ts`, `DetectorEngine`, `app/api/cron/insight-detect/**` and the briefing files never import `quietFilter`, `learnQuiet` or `AdvisorQuietStateRepository` (SB-5, WR-3); briefing files read no `insights` (P-3); My Day's exclusion adds no query clause (WR-4).
- Copy: the new keys exist in en, he and es and contain no em dash (a test over the key list); the card renders the two answers by label.

**Guards affected.** `oneReaderOfHistory.guard.test.ts` (the route calls `learnQuiet`, not `listSince`); `oneWriterPerStore.guard.test.ts`; `lib/audit/__tests__/eventAudience.test.ts`; the existing insights route tests (snooze bound, `automate` 409) unchanged.

**Migration / env.** None. The flag stays off in production. WR-7: QA runs on fixtures and unit tests, or with the flag on in one preview deployment **only through ENV-B5** ([§13](#13-post-deploy-and-env-steps-consolidated)); a preview reaches the production database, so only the designated test account, never the chat eval account.

**Acceptance (QA).** The 5.4 lines that do not need the list: question once with two answers; the fourth card not shown on the dashboard; run reset by `approved`; exposures neutral; Not now and unanswered return after 30 days and one later dismissal does not re-quiet; Needs-you and held untouched; fails open; another user's insight 404; platform-wide switch only; copy parity; flag off unchanged.

---

## 12. Slice B-6: hidden list and undo

**Goal.** The owner sees every quiet type and brings any back in one press. After this deploy the flag goes on.

**Requirement ids.** B1-R9, B1-R10, B1-R11, SB-2 (undo), SA condition 1.

**Files to modify**

| File | Change |
|---|---|
| `components/business-os/insight/InsightAdvisorCard.tsx` | footer when `quiet.types.length >= 1`: "{count} kinds of advice hidden" (one / other) and "Show list"; the list ("Hidden advice"): label, reason ("Hidden until {date}" in the owner's locale and business timezone, or "Hidden: not relevant"), "Show again"; after undo, "This kind of advice will show again." and a refetch; on failure the error line and nothing changes; keyboard reachable and labelled |
| `hooks/useInsights.ts` | `showAgain(recommendationType)` calling the undo route, then `refresh` |
| `app/api/business-os/insights/route.ts` | `quiet.types` entries carry `fallbackTitle` (the title of the state row's `insight_id`, read user-scoped in one batched call through `InsightRepository`, owner view only) |
| `lib/business-os/insight/repository/InsightRepository.ts` | `findTitlesByIds(userId, ids)` if no existing method fits (Dev confirms; `.eq('user_id')`, `.in('id')`, columns `id, title`) |
| `lib/business-os/translations/{en,he,es}.ts` | `insights.quiet.footer_one`, `insights.quiet.footer_other`, `.showList`, `.list.title`, `.row.until`, `.row.notRelevant`, `.row.showAgain`, `.undone` (the plural pair follows the files' existing `_one` / `_other` convention) |
| `lib/audit/events.ts`, `lib/audit/eventAudience.ts` | `BOS_ADVISOR_QUIET_UNDONE` |

**New files.** `app/api/business-os/insights/quiet/route.ts` ([§2.2](#22-press-time-spell-answer-and-undo-sb-2)) and `app/api/business-os/insights/quiet/__tests__/route.test.ts`.

**Labels (SA condition 1).** Static `insight.detector.<id>` first; then `fallbackTitle`; a type with neither is W-Q7. Dev lists, in the code review notes, every detector id and every `correlated_<patternId>` with no static key (WR-12: 50 detector classes, 24 with keys, so 26 detectors plus every story pattern; `fallbackTitle` covers them, no new copy).

**Tests.** Undo route: 401; 400 on a malformed type; 404 with no write when the caller has no row for the type (incl. a type that exists for another user); happy path sets `shown`, NULL, `run_from = now`, one audit; works with the flag off. WR-9: every detector id in the catalog and every `correlated_<patternId>` matches the undo route's `^[a-z0-9_:]+$` (otherwise a type could be hidden with no way back). Card: footer singular at 1 and plural at 2; list rows by reason; Show again removes the row and refetches; a failed undo shows the error and keeps the row. Acceptance-level unit: after Show again, the next quiet needs three new negative reactions (`run_from` moved).

**Guards affected.** `admin` guards none (owner route); `oneWriterPerStore.guard.test.ts`; `quietIsPlatformWide.guard.test.ts` covers the new route; copy parity test extended to the new keys.

**Migration.** None.

**Env.** ENV-B4: switch `ADVISOR_QUIETING_ENABLED=true` in Vercel production, platform-wide, **after the B-6 deploy is Ready** ([§13](#13-post-deploy-and-env-steps-consolidated)).

**Acceptance (QA).** The remaining 5.4 lines: "not relevant" still hidden at day 100 until Show again; Show again makes the next card visible on the next load; the list names each type, its reason and until when; the hidden-list keyboard path.

---

## 13. Post-deploy and env steps (consolidated)

Every step follows `env-change-protocol` (tier, placement against merge and deploy, a probe that can fail, a record).

| # | Slice | Step | Tier | When | Probe |
|---|---|---|---|---|---|
| ENV-B0 | B-1 | Confirm each counted-since date against the production deploy Ready time of its PR | read | before merge | the deploy list for #764, #767, #768, #771, #772 |
| ENV-B1 | B-4 | Apply 20261152: pre-check all `ok`, checker rows FAIL first, user pastes, checker all `ok`, Supabase advisors clean for the table | production, user-executes the paste | before merge, after SA code review and the user's diff approval | the checker |
| ENV-B2 | B-4 | Apply the generated 20261153 | production, user-executes | right after the B-4 deploy is Ready, same sitting | its checker; the admin Danger Zone version check passes |
| ENV-B3 | B-4 | Confirm `ADVISOR_QUIETING_ENABLED` absent in Vercel production and preview | read | before merge | Vercel env list |
| ENV-B4 | B-6 | Set `ADVISOR_QUIETING_ENABLED=true` in Vercel **production** (one value, every account), redeploy so the server reads it, record the date | production setting | **after the B-6 deploy is Ready**, never before | Before: the GET on the designated test account answers `quiet.enabled: false`. After: `true`. Then three Dismiss presses on one fixture detector's cards on that account answer `askQuiet` on the third and create one state row; Show again removes it. The probe fails if `enabled` stays false |
| ENV-B5 | B-5, B-6 (optional, WR-7) | Set `ADVISOR_QUIETING_ENABLED=true` on **one preview deployment only**, for QA | preview setting | after the slice's preview is built, before QA; removed when QA ends | Before: the preview's GET answers `quiet.enabled: false`. After: `true` on the preview and still `false` on production. Only the designated test account is used (a preview reaches the production database); never the chat eval account. Rollback: remove the preview variable |

Rollback for ENV-B4: remove the variable and redeploy. Quiet rows stay but nothing reads them (`enabled: false`), so every card shows again.

---

## 14. Questions for SA before code

| # | Question | Dev default |
|---|---|---|
| W-Q1 | SB-9 says "B-4 carries the one migration", but the precedent (20261146, 20261148) and the generator require a generated cleanup migration whenever a table enters the plan with an FK the review must list (`advisor_quiet_state_insight_id_fkey` to `insights`, and the business FK) | Ship two files in B-4: 20261152 (table) and 20261153 (generated cleanup, applied right after the deploy is Ready). If SA prefers no `insight_id` FK (a plain uuid), the business FK still enters the review, so the second file is still needed |
| W-Q2 | Table name | `advisor_quiet_state` |
| W-Q3 | Undo as a sibling route vs a type-keyed action in the same POST (SB-2 says "sibling action") | Sibling route `POST /api/business-os/insights/quiet`, so both routes keep "find the owner's row first" as the first step ([§2.2](#22-press-time-spell-answer-and-undo-sb-2)) |
| W-Q4 | SB-3 puts the `quiet` part in `learnAttention`. The dashboard GET does not build `BusinessState` and needs only the active types | Export `learnQuiet` from `attention.ts` (same file, same internal code); the GET reads only the quiet state, the press reads the history too. The one-reader guard gains rule 7 |
| W-Q5 | The health summary narrative (P-5) lists critical active insights, written by the detect cron | Not filtered: the detect run must not read quiet state for anything it writes, and the review is a report of the business, not advice pushed again |
| W-Q6 | B2-R5 "From {date}: up to today, at most 12": which 12 when the date is more than 12 weeks back | The first 12 blocks from the date, so pilot weeks 2, 6 and 12 read directly |
| W-Q7 | A quiet type with no static label and no surviving insight title (the FK set it NULL) | Show the static label of its family when one exists, else the type id humanised (underscores to spaces). No new copy key; SA may prefer a new key, which then needs the owner's copy approval |
| W-Q8 | The GET over-fetches `limit + activeQuietCount` (max 50) so quiet types do not shrink the carousel | As written; the alternative is to accept fewer cards |
| W-Q9 | The press-time run read adds one 90-day history read (paged) to every advisor Dismiss and Not now while the flag is on | Accepted: presses are rare and the read is the same one the detect cron already does per user |
| W-Q10 | The undo route works with the flag off | Yes: it can only un-hide |

---

## 15. Task checklist

### Slice B-0
- [x] ✅ 0.1 `BOS_LEAD_ALERT_NOT_SENT` in `events.ts` and `eventAudience.ts` (plus the `filterOptions.ts` group rule and the pinned split in `eventAudience.test.ts`)
- [x] ✅ 0.2 One audit row per non-alert outcome in `alertOwnerOfEmailEnquiry.ts`, with the WR-6 proof object
- [x] ✅ 0.3 `alertNotSentIsAudited.test.ts` (all 11 reasons, alerted writes none, WR-6 both throws, rejected and throwing audit harmless, S3-8 claim pinned)
- [x] ✅ 0.4 `noPerInsightDelete.guard.test.ts` (SB-8) with failing fixtures and the WR-10 per-chain true negatives
- [x] ✅ 0.5 Re-count `console.*` in touched files: 0 in each (`alertOwnerOfEmailEnquiry.ts`, `events.ts`, `eventAudience.ts`, `filterOptions.ts`)

### Slice B-1
- [ ] 1.1 `reactionMeaning.ts`; `attention.ts` imports it; existing tests green
- [ ] 1.2 `minInterval.ts`; `preSendGate.ts` imports it; agreement test
- [ ] 1.3 Admin readers on five repositories; `adminReadMethods` pins
- [ ] 1.4 `weekRange.ts`, `weeklyMeasures.ts`, `doubleContact.ts`, `countedSince.ts` and their tests
- [ ] 1.5 The route and its integration test
- [ ] 1.6 `KNOWN_NON_GATE_IMPORTERS` entry; `npm run test:bos-entitlements`
- [ ] 1.7 Register row and census in `ADMIN_IDENTIFICATION_AND_ACCESS.md`
- [ ] 1.8 `oneReaderOfHistory` rules 5 and 6
- [ ] 1.9 ENV-B0 counted-since confirmation

### Slice B-2
- [ ] 2.1 `LearningLoopMeasuresSection.tsx` with the range control
- [ ] 2.2 `Fold` in `BusinessOsPanel.tsx`
- [ ] 2.3 Error-copy table complete; render test; nav test

### Slice B-3
- [ ] 3.1 Tile id, metrics, rule, vocabulary
- [ ] 3.2 Evaluator wiring (green eligible, lower bound, unavailable)
- [ ] 3.3 All-accounts reader and the health-summary read
- [ ] 3.4 Tile and route tests

### Slice B-4
- [ ] 4.1 20261152 + rollback + pre-check + checker + text test
- [ ] 4.2 `AdvisorQuietStateRepository` and its test
- [ ] 4.3 `quiet` part, `learnQuiet`, types; `quietPart.test.ts`
- [ ] 4.4 `isAdvisorQuietingEnabled()`; `docs/feature_flags.md`
- [ ] 4.5 Registrations: descriptors, `businessOwnedTables`, 20260916 array, export classification
- [ ] 4.6 Generator bump, regenerated 20261153 set + pre-check + checker
- [ ] 4.7 `oneWriterPerStore` and `oneReaderOfHistory` rule 7
- [ ] 4.8 `npm run test:bos-entitlements`; ENV-B1, ENV-B2, ENV-B3

### Slice B-5
- [ ] 5.1 Press-time spell in the POST; `quiet_answer`
- [ ] 5.2 GET filter (`quietFilter.ts`), My Day exclusion, `quiet` in the response, over-fetch
- [ ] 5.3 Hook state and the card's question
- [ ] 5.4 Copy keys (prompt, answers, done, error)
- [ ] 5.5 Audit events
- [ ] 5.6 The four guards and the route tests
- [ ] 5.7 Dev confirms `getCorrelatedInsights` rows carry `detector_id` = `correlated_<patternId>`

### Slice B-6
- [ ] 6.1 Undo route and its test (incl. WR-9 type-shape test)
- [ ] 6.2 Footer, list, Show again in the card; hook `showAgain`
- [ ] 6.3 `fallbackTitle` in the GET; `findTitlesByIds` if needed
- [ ] 6.4 Copy keys (footer, list, row, undone); parity test
- [ ] 6.5 List of detectors and story types with no static label (WR-12: expect 26 of 50 detectors, plus every `correlated_*`)
- [ ] 6.6 ENV-B4 after the deploy is Ready

---

## 15a. Implementation notes

### B-0 (2026-12-08, Dev, branch `fix/learning-loop-phase-b-0`)

| Item | Note |
|---|---|
| G-1 write | `alertOwnerOfEmailEnquiry` now runs `alertOnce(input, proof)` inside the existing `try`, then, when `alerted === false`, awaits `auditNotSent(userId, reason, proof.ownedContactId)`. The write goes through `logAndFlush(entry, logger, { reason: 'email enquiry alert not sent', continues: 'the run outcome is unaffected' }, AuditTrailService.getInstance())` (SA CR-1: measure data must land before a serverless run freezes; bounded at `AUDIT_FLUSH_TIMEOUT_MS`, never throws). It sits inside `Promise.resolve().then(...).catch(...)`, so a synchronous throw from `getInstance()` is logged with the helper's own line (`Audit flush on email enquiry alert not sent failed; the run outcome is unaffected`, carrying `userId` and `action`) and never changes the outcome. Not `writeNow` (SA ruling 1) |
| WR-6 | `proof.ownedContactId` is set immediately after the user-scoped `findById` succeeds. So `no_contact`, both `access_denied` paths and a throw during the ownership read carry `entityId: null`; every later reason (incl. a throw after the claim, and the alert service's own `threw`) carries the contact id |
| Row shape | `{ action: 'BOS_LEAD_ALERT_NOT_SENT', entityType: 'crm_contact', entityId, userId, details: { reason } }`; severity `info` comes from `EVENT_METADATA`. The test asserts the exact object, so nothing else can be added silently |
| S3-8 | Claim release and keep logic untouched; pinned again in the new test (definite non-sends release, `threw` keeps, also when the audit write rejects) |
| Differs from plan | `lib/audit/filterOptions.ts` needed a `BOS_LEAD_ALERT_` group rule (label "Business OS Lead Alerts"): without it the event fell into a fallback group named "Bos", which `filterOptions.test.ts` forbids. `alertOwnerOfEnquiry.test.ts` (the Phase A test of the same function) gained an `AuditTrailService` mock so it stays off the network |
| G-5 guard | Scans 1,000+ product files; test files and `lib/business-os/purge/` are out of scope (SB-8 says product code). Table match: literal `'insights'` in any quote, or a same-file alias (`const X = 'insights'`, `tableName = 'insights'`, `KEY: 'insights'`). A run-time table name (`.from(table)` from a list) is not resolvable by a source scan and is stated as out of scope in the guard header. The floor asserts the scan found the known readers (`InsightRepository.ts`, `AutomationManager.ts`) and more than 10 `insights` chains, so an empty or broken match fails |
| WR-10 | Chains end at `;` at their own depth, at a bracket closing their enclosing expression, or at the next `.from(` at their own depth (so a nested `Array.from(` does not end one). `AutomationManager.ts` is asserted to contain an `insights` chain and a deleting `insight_automations` chain, and to pass |
| CR-1 fix | Both `AuditTrailService` mocks gained `flush`; the new test asserts one `flush` per non-alert (after the `log`), none on an alerted run, a rejected `flush` is harmless, and the failure assertions use the helper's message; `__resetAuditFlushChainForTests()` runs in `beforeEach` of both test files. Re-run of the same files and guards: 43 suites, 552 tests, green |
| Tests run | `alertNotSentIsAudited.test.ts`, `noPerInsightDelete.guard.test.ts`, `alertOwnerOfEnquiry.test.ts`, all of `lib/audit/__tests__/`, `app/admin/audit-trail/__tests__/filterOptions.guard.test.ts`, `no-deletion-paths.guard.test.ts`, all of `lib/business-os/leads/__tests__/` and `lib/business-os/insight/__tests__/`, `receptionistAlertsOnce.guard.test.ts`: all green. No full suite, no tsc, no build (per instruction) |

---

## 16. Risks

| Risk | Mitigation |
|---|---|
| The flag goes on before Show again exists | ENV-B4 is placed after the B-6 deploy (SB-9); the probe needs the list |
| A quiet type disappears from inside a parent card and the figures stop adding up | `withoutQuiet` keeps a quiet line inside a visible, not-quiet parent (SB-5); tested |
| The filter leaks into the detect run and closes quiet findings | Display-only guard: the detect cron and `DetectorEngine` never import it |
| Two presses race and both start a spell | UNIQUE row plus a conditional update that never touches an effective row; `started` comes from the affected row |
| A second interpreter drifts | `reactionMeaning.ts` plus guard rule 6 (no second `case 'snoozed'`) |
| An admin read returns a silent partial | Every reader errors at its ceiling; the tile turns amber |
| Cross-account exposure through admin readers | Admin gate first, one account per request, counts and keys only, callers pinned to `app/api/admin/**` |
| Counted-since dates off by a day | ENV-B0 confirms against deploy Ready times before B-1 merges |
| The cleanup function version drifts from the app pin | 20261153 applied right after the deploy in the same sitting; the Danger Zone refuses on mismatch (fail-safe) |
| Hidden-list label missing for a type | Static key, then title, then W-Q7; Dev lists the gaps |

---

## SA Workplan Review

**Reviewed by SA, 2026-12-08**
**Verdict:** ✅ **Approved with changes.** Nothing blocks. WR-1 to WR-6 change behaviour or a test and must be in the slice text before that slice's code starts; WR-7 to WR-13 are smaller. SA checks each at the code review of the slice that carries it. Owner decisions OB-1 to OB-9 and rulings SB-1 to SB-9 are not reopened.

### How it was checked

Read against the requirement (as corrected today, S-7 and S-8) on `fix/learning-loop-slice-8` at `9b2f56a9`. Every file the workplan names to modify exists, apart from one path written without its folder (`InsightPrioritizer.ts` is `lib/business-os/insight/prioritizer/InsightPrioritizer.ts`). Every guard it names exists: `security-definer-surface.guard`, `inventory-security-definer-functions`, `rangeCap.source.guard` (R2 judges `.limit(n)` above 1,000, so `listForUser`'s `.limit(1000)` passes), `oneReaderOfHistory.guard`, `adminReadMethods.guard`, `no-deletion-paths.guard`, `exportClassification` + `classification-baseline.json`, `descriptors.invariant`, `businessOwnedTables`, `oneWriterPerStore` (`STORES`), `enforcementPoints` (`KNOWN_NON_GATE_IMPORTERS`), `admin-authz-surface.guard`, `migrationNumberUnique.guard`, `testAccountCleanupSql`, `testAccountCleanupInboundFk.guard`, `m5WordingOnly.pin`, `rules.config`, `tests/jest-no-network.ts` (G8). `20261151` and `20261152` are free on the folder, `origin/main`, every remote branch (602 checked) and `supabase/held/`.

### Slice by slice

| Slice | Requirement fit | Guards | Tests | Result |
|---|---|---|---|---|
| B-0 | G-1 per SB-6 (all 11 reasons, classes match), G-5 guard per SB-8 | `no-deletion-paths` unchanged, `eventAudience`, `anEmailEnquiryIsTheOwners` | each reason, alerted writes none, rejected audit harmless, `threw` keeps claim, no personal fields | ✅ with WR-6, WR-10 |
| B-1 | B2-R1, R2, R5 to R14; SB-4 module; interval moved, not copied | `oneReaderOfHistory` 5 and 6, `adminReadMethods`, `rangeCap`, `admin-authz-surface`, `enforcementPoints` + entitlements checklist and `test:bos-entitlements` | route: 401, 403 before any read, 400 / 409 / 404 / 500, happy, one reader failing, read-only; pure units per measure incl. denominator 0 | ✅ with WR-5 |
| B-2 | 6.1, B2-R4/5/6/7/13/14; own range control justified against `DatePresets` (accepted) | sidebar nav test, no `learning_loop_pilot`, no `/admin/learning-system` | closed by default, no fetch until open, ranges, no data, one error, no PII, error copy complete | ✅ with WR-11 |
| B-3 | B2-R3, C-10R / C-11 / C-18; this slice's code review is the C-11 review | `adminReadMethods` (all-accounts method, one caller), `rangeCap`, `m5WordingOnly`, `evaluateHealth` | green / red / amber / unavailable; across two accounts; `send_failed_at` and owner repeat not counted; 401 / 403 | ✅ with WR-5 |
| B-4 | SB-1, SB-3, B1-R3/R7/R8/R12, OB-9 | `security-definer-surface` (no definer function), `no-deletion-paths` (follows the generator bump), `descriptors.invariant`, `businessOwnedTables`, `exportClassification`, `oneWriterPerStore`, `oneReaderOfHistory` 7, `migrationNumberUnique` | repository incl. no delete method; quiet part incl. day 100, OB-9, unreadable quiet vs unreadable history | ✅ with WR-1, WR-2, WR-3, WR-8 |
| B-5 | B1-R1 to R6, R10 to R13, SB-2, SB-5, OB-1 to OB-3 | four new guards (Needs-you untouched, platform-wide switch, display-only, briefing) + `oneReaderOfHistory`, `oneWriterPerStore`, `eventAudience` | route: spell on third press, no second spell, reset by `approved`, quiet read failing, flag off, 404 cross-tenant, 409 twice, 401 / 400; GET on / off / failing; filter cases | ✅ with WR-3, WR-4, WR-7 |
| B-6 | B1-R9 to R11, SB-2 undo, condition 1 | `oneWriterPerStore`, platform-wide guard, copy parity | undo: 401, 400, 404 no write (incl. another user's type), happy, flag off; card footer one / other; failed undo keeps the row | ✅ with WR-9, WR-12 |

### Migration review (20261151, generated 20261152)

| Check | Finding |
|---|---|
| DDL | Matches SB-1. CHECK shape on `state` / `hidden_until` makes "NULL means until undone" a database fact; no sentinel. UNIQUE `(user_id, recommendation_type)` also serves every user-scoped read. `insight_id` FK `ON DELETE SET NULL` kept (W-Q1). Optional: an index on `insight_id` so a per-insight delete does not scan, cheap and harmless; Dev's call |
| RLS and grants | RLS on, one owner `SELECT` policy `TO authenticated`, anon revoked, authenticated write privileges revoked, service role all. Same shape as 20261145. No trigger, no function, so nothing for the definer guard ✅ |
| `user_id` scoping | Every repository statement `.eq('user_id', userId)`; undo can only match the caller's rows; the type on press and answer comes from the found insight, never the body ✅ |
| Pre-check | Proves the absent table, the three FK targets, `business_profiles.user_id` unique ✅ |
| Checker | Columns, four CHECKs, UNIQUE, both FKs with `ON DELETE`, RLS, exactly one policy, grants, no definer function; proved to FAIL before the apply ✅ |
| Rollback | Present. Needs WR-8 wording |
| Timing (`supabase-ops` §4) | 20261151: the deployed code never names the table, so test 1, **before merge**, after SA code review and the user's diff approval ✅. 20261152: the B-4 app pins the new cleanup version and the old deployed code pins 20261148, so test 2, **right after the B-4 deploy is Ready**, same sitting ✅ |
| Registrations | Descriptor (`reset`, `insights`, LEAF, export excluded as activity, the same class as `owner_insight_history`), `businessOwnedTables`, the 20260916 array, export baseline, generator FK review rows, `oneWriterPerStore` ✅ |

### Rulings on §14

| # | Ruling |
|---|---|
| W-Q1 | **Approved:** two files in B-4, 20261151 (table) and the generated 20261152 (cleanup), and keep the `insight_id` FK. SB-9's "one migration" meant one hand-written schema change; the generated cleanup is its required companion, as for 20261146 and 20261148. |
| W-Q2 | **Approved:** `advisor_quiet_state`. |
| W-Q3 | **Approved:** sibling route `POST /api/business-os/insights/quiet`. It is what SB-2 meant by a "sibling action", and it keeps "find the caller's row first" as each route's first step. |
| W-Q4 | **Approved, narrowed by WR-3:** `learnQuiet` exported from `attention.ts`, sharing the internal code with `learnAttention`. The quiet reader is passed explicitly, never built by default, so only the GET and the press read quiet state. |
| W-Q5 | **Approved:** the weekly health review is not filtered. It is a report written once per period by the detect run, not a card pushed again, and the detect run must not read quiet state. Add one line to the insights module doc saying the weekly review may mention a quiet type. |
| W-Q6 | **Approved:** the first 12 blocks from `from`. Label each block with its number from `from` and its UTC dates so "week 2 / 6 / 12" reads directly. |
| W-Q7 | **Approved, no new copy key:** humanised type id as the last resort, plus one `warn` log when it is used. In practice it cannot happen: `insights` rows are deleted only by whole-account wipes, which delete the state row too (SB-8), and only `audit_trail` is archived. |
| W-Q8 | **Approved:** over-fetch `limit + activeQuietCount`, capped at 50, as a best effort. Several cards of one quiet type may still leave fewer cards; that is acceptable. |
| W-Q9 | **Approved:** one paged 90-day history read per advisor Dismiss / Not now while the flag is on. Presses are rare and the read is bounded. |
| W-Q10 | **Approved:** undo works with the flag off. It can only un-hide. |

### Required changes

| # | Slice | Change | Priority |
|---|---|---|---|
| WR-1 | B-4 | **`startSpell`'s conditional update must not be `UPDATE` + `.or()` + `.select()`.** That combination fails with 42703 in production (`supabase-ops` §7). Use `{ count: 'exact' }` with no `.select()` and `started = count === 1`, or two conditional updates with no `.or()` (`state = 'shown'`; then `state in (quiet_not_now, quiet_unanswered)` and `hidden_until < now`). Insert first; take the update path only on unique violation `23505`. A repository test pins the call shape. | High |
| WR-2 | B-4, B-5 | **`run_from` must use database time, not the app clock.** At the spell, set `run_from` to the `created_at` of the newest reaction counted in the run, which is the triggering press as read back by `learnQuiet`. `learnQuiet` returns it per type (for example `runEndsAt`). With `now` from the app, a function clock behind the database leaves the triggering press after `run_from`, so it counts toward the next run, and one later dismissal after a Not now spell would make 2 of 3. Test: a triggering row whose `created_at` is later than the app's `now` is not counted after the spell. `showAgain` may keep `now` (no card of the type is on screen between the undo and the next load). | High |
| WR-3 | B-4, B-5 | **Quiet state is never read by the detect run, chat or the briefing.** `AttentionReaders.quietState` gets **no default**: `learnAttention` computes the `quiet` part only when the reader is passed, and `buildLearned.ts` stays unchanged and does not pass it. So `buildBusinessState` callers (detect cron, chat) never read the table. Change B-4's acceptance line from "`learned.attention.quiet` present in the detect cron's state" to "absent from it". Extend `quietIsDisplayOnly.guard` so `buildLearned.ts`, `DetectorEngine`, `app/api/cron/insight-detect/**` and the briefing files never import `AdvisorQuietStateRepository` or `learnQuiet`. SA condition 4 is then moot (noted in the requirement). | Medium |
| WR-4 | B-5 | **My Day's exclusion is in memory.** Filter after the existing read in `getPendingInsights`, on the raw row's `detector_id` and before mapping, in the same way as the `handled_by` filter beside it. Add no clause to its direct `supabase.from('insights')` query: that file is a flagged deprecated direct-query path and must not be extended. | Medium |
| WR-5 | B-1, B-3 | **Double contact pairs on `(user_id, job_id, entity_id)`, never on `(job_id, entity_id)` alone.** The tile's all-accounts reads (`listAdminMessagesAllAccountsInWindow` and `listAdminEarlierMessagesForEntities(null, …)`) mix accounts. Fixture: the same `entity_id` and job under two accounts inside the interval counts 0. | Medium |
| WR-6 | B-0 | **The outer `threw` audit needs to know whether ownership was proven.** `alertOwnerOfEmailEnquiry` cannot see what `alertOnce` had verified when it threw. Pass a small context that `alertOnce` fills after step 1 (contact read as this user's), and use it for `entityId` (the contact id when proven, else null). Tests: a throw after the claim carries the contact id (so measure 6 can subtract it by contact); a throw before the ownership read carries null. | Medium |
| WR-7 | B-5, B-6 | **Running with the flag on in a preview is an env change.** Either add ENV-B5 (preview tier, set on that preview only, before-state, a probe that `quiet.enabled` is true on the preview and false on production, rollback by removing it), or state that QA uses fixtures and unit tests only. A preview reaches the production database (localhost and previews run against production), so use only the designated test account, never the chat eval account. | Low |
| WR-8 | B-4 | **Rollback wording for 20261151:** "Before ENV-B4 the table is empty. After ENV-B4: **no known undo for data**. Dropping the table discards owners' Not relevant answers (their cards return, which is the fail-open direction). Switch the flag off (ENV-B4 rollback) before any table rollback." | Low |
| WR-9 | B-6 | **Undo must be able to reach every type.** Add a test that every detector id in the catalog and every `correlated_<patternId>` matches the undo route's `^[a-z0-9_:]+$`. Otherwise a type could be hidden with no way back (a 400 on Show again). | Low |
| WR-10 | B-0 | **The G-5 guard works on the chain, not the file.** Add a true-negative fixture: a file with `.from('insights')` in one chain and `.from('insight_automations').delete()` in another must pass. `AutomationManager.ts` is that file today. | Low |
| WR-11 | B-2 | Put the render test in `app/admin/users/__tests__/`, beside `businessOsPanel.render.test.tsx`, and check error-copy completeness in the `summaryErrors.contract.test.ts` pattern, not in a new `components/__tests__/` folder. | Low |
| WR-12 | B-6 | **E-7 correction:** the catalog holds **50 detector classes** (51 `.ts` files with `BaseDetector`, plus `__tests__`). 24 have `insight.detector.<id>` keys, so **26 detectors and every `correlated_*` pattern have none**. The `fallbackTitle` (owner view only) covers them, and no new copy is needed. Task 6.5's list should give these numbers. | Low |
| WR-13 | B-5 | Note in the route comment: `updateStatus` discards `logHistory`'s error, so a failed history write means the run read misses that press. No spell is started, which is the conservative direction. Do not change `updateStatus` in B-5 beyond checking the update's own result. | Low |

### Dev findings that differ from the requirement

| Finding | SA check | Requirement |
|---|---|---|
| No advisor lines in the daily briefing, its email or a digest (E-2, E-3) | ✅ Confirmed: no `insight` read in `lib/business-os/briefing/*`, `DailyBriefingDispatchService`, the email template or the cron; `getDigestInsights` has no caller | **Corrected** (S-7): B1-R5, 5.4 line 1, condition 2 annotated |
| The carousel filter goes in `GET /api/business-os/insights`, not `buildBusinessState` (E-1) | ✅ Confirmed: the GET reads `findActive` + `getCorrelatedInsights`; `LiveDashboard` rolls up client side at :766 with `cardThisBelongsInside` | **Corrected** (S-8): section 7 performance line, section 8 code row; condition 4 annotated |
| 24 of 52 detectors have static labels (E-7) | ⚠️ 24 keys is right; 52 is a file count, not detectors (50 detectors, 26 unlabelled) | No change: the requirement states no number. Workplan WR-12 |

### Needs the owner

Nothing blocks. One thing for the owner to know: 26 detectors and every story pattern have no static label, so the hidden list names them by their latest card title. That title is in the owner's language, but it may change between showings. Proper static labels would be new copy in en, he and es for the owner to approve. That is optional and outside Phase B unless the owner asks.

### Approval

[x] Workplan approved with changes WR-1 to WR-13. Proceed with B-0 once TL records 20261151 and 20261152 in the coordination file. Each slice comes back to SA for code review. B-3's code review is the C-11 review of the new Health metric, and B-1's walks the `business-os-entitlements` checklist.

---

## SA Review Notes

See [SA Workplan Review](#sa-workplan-review) above. Code review notes per slice are added here.

### SA Code Review: B-0

**Code Review by SA — 2026-12-08**
**Status:** 🔄 Fix Required (one Medium item, CR-1; everything else approved)

Read: the full uncommitted diff on `fix/learning-loop-phase-b-0` (`events.ts`, `eventAudience.ts`, `eventAudience.test.ts`, `filterOptions.ts`, `alertOwnerOfEmailEnquiry.ts`, `alertOwnerOfEnquiry.test.ts`) and the two new tests. Ran: `alertNotSentIsAudited.test.ts`, `noPerInsightDelete.guard.test.ts`, `alertOwnerOfEnquiry.test.ts`, `eventAudience.test.ts`, `filterOptions.test.ts`, `filterOptions.guard.test.ts`, `no-deletion-paths.guard.test.ts`: 7 suites, 153 tests, all green. Jest cache cleared. No tsc, build or full suite (per instruction).

**What is right.** G-1 matches SB-6 and §2.6: one row per non-alert, `details: { reason }` only, `alerted` writes none, `threw` keeps its claim (S3-8), definite non-sends still release it. WR-6 is built as ruled: `proof.ownedContactId` is set only after the user-scoped `findById` succeeds, so a refused or unparsable id never reaches the trail. Tenant isolation holds: `userId` is the run owner's (`MutateExecutor` ctx), never caller-supplied, and the entity id is only one proven to be that owner's. No owner text or PII in the row (pinned by `expectNoPersonalFields`). Non-blocking: the `Promise.resolve().then(...)` wrapper also catches a synchronous `getInstance()` throw, and it is tested. Pino only, errors as `{ err }`; `console.*` count 0 in every touched file. The registration is complete (catalogue, metadata `info`, audience `bos`, pinned split 90/83/84 = 257, filter group). G-5 meets SB-8 and WR-10: per-chain, comments stripped, literal + same-file alias + member-constant forms, a nested `Array.from(` does not end a chain, and every rule has a fixture that fails. I checked what the guard cannot see: no dynamic `.from(table)` delete outside the purge engine has a table list that can hold `insights` (the two `.from(TABLE).delete()` hits are other tables and are alias-resolved); BizQL has no `insights` delete op; the only SQL `DELETE FROM insights` is the whole-account demo seed (20260804).

#### Code Review Comments
1. `lib/business-os/leads/alertOwnerOfEmailEnquiry.ts` `auditNotSent` — **CR-1: use the bounded flush, not a bare queued `log()`.** These rows are measure 6 data: a lost row turns a legitimate skip into an unexplained enquiry, which reads as a miss. `log()` only queues; the batch timer is 5 s and unreferenced, and `lib/audit/boundedAuditFlush.ts` documents production losing exactly such rows when a serverless instance freezes. Nothing on the agent-run path flushes the audit queue. Change: keep the `Promise.resolve().then(...)` wrapper (it is what catches a synchronous `getInstance()` throw) and call `logAndFlush(entry, logger, { reason: 'email enquiry alert not sent', continues: 'the run outcome is unaffected' }, AuditTrailService.getInstance())` inside it. Passing the instance as the sink keeps the existing test seam. Tests: give both `AuditTrailService` mocks (`alertNotSentIsAudited.test.ts`, `alertOwnerOfEnquiry.test.ts`) a `flush` mock; assert `flush` is called once per non-alert and never on an alerted run; the two "audit failed" assertions move to the helper's own line (`Audit flush on … failed; …`, which carries `userId` and `action`, not `reason`), and call `__resetAuditFlushChainForTests` in `beforeEach`. Update the header comment and §15a ("Uses `log()` (queued…)"). Cost: at most `AUDIT_FLUSH_TIMEOUT_MS` (2 s) on a non-alert, once per filed enquiry, never a failure. — Priority: **Medium**

#### Rulings on the Dev's open points
1. **`log()` vs `writeNow`: neither as built; use `logAndFlush` (CR-1).** `writeNow` is reserved by its own contract for confirmed write-ahead and destructive-outcome rows where the caller must act on `{ written }`; this caller does nothing different either way, so `writeNow` would be a misuse. But plain `log()` is not enough for measurement data on a serverless run. `logAndFlush` is the platform's pattern for "must land, must not block" (boost, issue-report drain, plan changes). The slice 7 held-send audit's use of `log()` is not a precedent for measure data; it is out of scope here.
2. **G-5 scope: approved as built.** Tests are not product paths (SB-8). `lib/business-os/purge/` is the whole-account engine with its own guards (`no-deletion-paths`, the descriptors); exempting it is correct. Dynamic `.from(table)` is out of scope because no source scan can resolve it, and I confirmed none outside purge can reach `insights` today. SA added two more out-of-scope lines to the guard header (trivial, comment only, re-run green): a builder split across statements, and a delete inside SQL (`.rpc()` or a migration). Neither exists today, and either one would be a pattern or schema change that comes to SA anyway.
3. **`filterOptions.ts` `BOS_LEAD_ALERT_` group rule: approved.** It is required (`filterOptions.test.ts` forbids the fallback "Bos" group), additive, and follows the slice 7 `BOS_HELD_SEND_` precedent. The prefix is broad enough for later lead-alert events and collides with no existing prefix.

#### Optimisation Suggestions
- Inherited from `no-deletion-paths`: the block-comment strip can swallow code if a string literal holds `/*` (a glob such as `'**/*.ts'`). It fails toward missing a chain, but no file that touches `insights` has one today. Not blocking.

#### Migration numbers (B-4)
Renumbered on TL's instruction: **20261152** (table) and **20261153** (generated cleanup), because `20261151` is claimed by `RETIRED_CLAUDE_MODELS_WORKPLAN.md` (PR #769). SA updated every forward reference (§2.1 generator row, §4, §5 table and ⚠️ note, B-4 files / new files / migration line, §13 ENV-B1/ENV-B2, §14 W-Q1, §15 tasks 4.1/4.6, §16). The SA Workplan Review and the Change History keep the numbers as they were recorded. Order, timing and gating are unchanged: 20261152 before merge, 20261153 right after the B-4 deploy is Ready, same sitting.

#### Code Approved for QA: No, not until CR-1 is done
Once CR-1 is in and its tests are green, B-0 goes to QA without another SA pass. SA checks CR-1 against the diff at handover.

---

## QA Testing Report

### QA: B-0

**QA — 2026-12-08**
**Test mode:** full (focus G-1 and G-5), plus regression over the neighbouring suites
**Strategy used:** A (Jest unit and source guards, all seams mocked), plus a mutation check of the G-5 guard against the real tree, and the G8 no-network gate. No B (integration) or D (browser): B-0 has no route, no UI and no migration.
**Focus:** api (service), security (WR-6 entity id, no PII), schema (audit catalogue registration)
**Skipped:** full suite, tsc, build (per instruction); live audit-trail row check (would need a real run against the live database; the row shape is pinned by an exact `toEqual`)
**Input source:** TL prompt

#### What was checked by reading the code (`lib/business-os/leads/alertOwnerOfEmailEnquiry.ts`)
- The outer function runs `alertOnce(input, proof)` inside the existing try/catch. When `alerted === false` it awaits `auditNotSent` exactly once, so every return path and the catch go through one write. On `alerted: true` nothing is written.
- `auditNotSent` calls `logAndFlush(entry, logger, ctx, AuditTrailService.getInstance())` inside `Promise.resolve().then(...).catch(...)` (CR-1 as ruled). `logAndFlush` never throws, is bounded at `AUDIT_FLUSH_TIMEOUT_MS` and clears its timer. A synchronous `getInstance()` throw is caught by the wrapper.
- The entry is `{ action, entityType: 'crm_contact', entityId: proof.ownedContactId, userId, details: { reason } }`: no name, address, phone or subject.
- `proof.ownedContactId` is set only after the user-scoped `findById` returns a row (WR-6). So `no_contact`, both `access_denied` paths and a throw before or during the ownership read carry null.
- Claim keep and release (S3-8) is untouched. `DEFINITELY_NOT_SENT` still releases, `threw` keeps, and the audit runs after `alertOnce` has finished, so it cannot reorder or skip the release.
- The `LeadAlertResult.reason` union (`disabled | no_owner_email | send_failed | threw`) is a subset of `EmailEnquiryAlertReason`, so every service outcome maps to one of the 11 reasons.
- Registration: event constant, `info` metadata, `bos` audience, `BOS_LEAD_ALERT_` filter group, and the pinned split 90/83/84 = 257 are all present.
- `console.*` count is 0 in all four touched source files.

#### Test Coverage
| Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|
| G-1: each of the 11 reasons writes exactly one `BOS_LEAD_ALERT_NOT_SENT` row | ✅ | Pass | `alertNotSentIsAudited.test.ts`: 12 fixtures (`access_denied` twice: non-uuid and not-owned), plus a set-equality test against all 11 reasons |
| Details are `{ reason }` only, no personal fields | ✅ | Pass | Exact `toEqual` on the whole row, plus `expectNoPersonalFields` (name, email, phone, subject) |
| Written through `logAndFlush` (CR-1): one `log` then one `flush` per non-alert | ✅ | Pass | Call count and invocation order asserted for every reason |
| An alerted run writes no row and flushes nothing | ✅ | Pass | Happy path |
| WR-6: contact id only when ownership was proven | ✅ | Pass | null for `no_contact`, both `access_denied` paths and a throw during `findById`; the contact id for `unreadable` and every later reason, and for a throw after the claim |
| An audit or flush failure never changes the outcome or throws | ✅ | Pass | Rejected `log`, rejected `flush`, throwing `getInstance()`: same outcome each time, one error line with `userId` and `action` |
| S3-8: definite non-sends release the claim, `threw` keeps it, also when the audit fails | ✅ | Pass | `send_failed` with a rejected audit still deletes `claim-1`; `threw` (rejected notify, or service-reported) never deletes, including with a rejected audit |
| Activity timeline unchanged (no new activity row) | ✅ | Pass | The activity repo mock exposes only `list`, `claimLeadAlert` and `delete`. Any other write would throw and turn the outcome into `threw`, and every fixture got its expected reason |
| G-5 guard passes on the real tree | ✅ | Pass | 14/14 |
| G-5 guard fails on a per-insight delete | ✅ | Pass | Built-in fixtures, plus a QA mutation check (below) |
| G-5 per chain, not per file (WR-10) | ✅ | Pass | True-negative fixtures and the real `AutomationManager.ts` asserted to pass |
| Registration: catalogue, audience, filter group, pinned split | ✅ | Pass | `eventAudience.test.ts`, `filterOptions` tests, `alertNotSentIsAudited` registration test |
| Phase A test of the same function stays green and off the network | ✅ | Pass | `alertOwnerOfEnquiry.test.ts` (now mocks `AuditTrailService` with `flush`) |
| G8: no test reaches the network | ✅ | Pass | 0 refusals |

**Happy path confirmed:** an alerted run returns `{ alerted: true }` and writes no audit row.
**Failure paths confirmed:** all 11 non-alert reasons; a throw before and after ownership; a rejected audit write, a rejected flush and a throwing audit service.

#### G-5 mutation check (QA)
A temporary product file `lib/business-os/insight/zzQaTmpPerInsightDelete.ts` was added, the guard was run, and then the file was deleted:
1. A multi-line `supabaseServer.from('insights').delete().eq('id', id).eq('user_id', userId)`: the guard **failed**, naming the file and chain (1 failed, 13 passed).
2. A constant form `const INSIGHTS_TABLE = 'insights'; ...from(INSIGHTS_TABLE).delete()`: the guard **failed**, naming the file and chain.
3. With the file removed: 14/14 pass. `git status` matches the starting state.

#### Issues Found

##### Bugs (must fix before commit)
None.

##### Performance Issues (should fix)
None. A non-alert now waits at most `AUDIT_FLUSH_TIMEOUT_MS` (2 s) for the flush, as SA accepted in CR-1. This happens once per filed enquiry that did not alert, and can never fail the run.

##### Edge Cases (nice to fix)
1. **Pre-existing, not B-0:** `const reason = (result.reason ?? 'threw') as EmailEnquiryAlertReason` is a cast. If `LeadAlertResult.reason` ever gains a value that is not in `EmailEnquiryAlertReason`, the compiler will not flag it, and that value would land in the G-1 row and in B-1's `LEAD_ALERT_REASON_CLASS` lookup unclassed. Today the unions line up, so nothing is wrong now. B-1 could replace the cast with a checked map, or with a `satisfies` on the union, so that a new service reason fails to compile. Severity: Low.

#### Test Outputs / Logs
```text
npx jest --ci lib/business-os/leads/__tests__/ lib/business-os/insight/__tests__/ lib/audit/__tests__/ \
  app/admin/audit-trail/__tests__/ lib/business-os/purge/__tests__/ lib/business-os/bizql/mutate/__tests__/ \
  lib/business-os/automations/__tests__/
Test Suites: 108 passed, 108 total
Tests:       1689 passed, 1689 total

NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>
PASS lib/business-os/leads/__tests__/alertNotSentIsAudited.test.ts
PASS lib/business-os/insight/__tests__/noPerInsightDelete.guard.test.ts
Test Suites: 108 passed, 108 total
Tests:       1689 passed, 1689 total
record files: 11, refusal lines (non-{"worker"}): 0

G-5 mutation: 1 failed, 13 passed (literal); 1 failed, 13 passed (constant); 14 passed after removal
```
Afterwards the Jest cache was cleared (`npx jest --clearCache`) and the scratch record dir was deleted.

#### Final Status
- [x] All acceptance criteria pass — ready for commit
- [ ] Issues found — Dev must address before commit

---

## Commit Info

[RM will populate this section]

---

## Change History

| Date | Change | Details |
|------|--------|---------|
| 2026-12-08 | QA: B-0 (pass) | All 11 G-1 reasons give one row with `{ reason }` only, sent through `logAndFlush`; WR-6, non-blocking and S3-8 confirmed. G-5 guard mutation-checked against the real tree (it fails on the literal and the constant form) and green with the change removed. 108 suites, 1689 tests green; G8 gate 0 refusals. No bugs; one Low pre-existing edge case (the service-reason cast) noted for B-1 |
| 2026-12-08 | SA code review: B-0 (Fix Required, CR-1) | G-1 and G-5 approved; WR-6 and WR-10 built as ruled. CR-1: the G-1 audit row uses `logAndFlush` with the service instance as its sink, not a bare queued `log()`. Rulings on the three open points recorded. Guard header gains two out-of-scope lines (SA). B-4 migrations renumbered to 20261152 (table) and 20261153 (generated cleanup) because PR #769 claims 20261151 |
| 2026-12-08 | B-0 implemented; WR-1 to WR-13 folded in | WR-1 to WR-13 written into the slice text they belong to (§2.1, §2.2, §2.3, §2.5, §2.6, §2.7, §2.8, §3.5, §5, B-0 to B-6, §13 ENV-B5). `InsightPrioritizer.ts` path corrected to `lib/business-os/insight/prioritizer/`. E-7 corrected per WR-12. B-0 code complete: G-1 audit row per non-alert (WR-6 proof object), `BOS_LEAD_ALERT_NOT_SENT` registered (events, audience, filter group), G-5 per-chain guard (WR-10). See §15a |
| 2026-12-08 | SA workplan review: approved with changes | Every named file and guard checked in the tree. 20261151 and 20261152 confirmed free. Migration plan approved (timing: 20261151 before merge, 20261152 right after the B-4 deploy). W-Q1 to W-Q10 approved (W-Q4 narrowed). Required changes WR-1 to WR-13, among them: `startSpell` avoids the UPDATE + `.or()` + `.select()` 42703 gotcha; `run_from` uses database time; quiet state read only by the GET and the press; My Day filtered in memory; double contact keyed per account; the G-1 `threw` row knows whether ownership was proven. Requirement corrected (S-7, S-8): no advisor lines in the briefing; the dashboard feed is the insights GET |
| 2026-12-08 | Created | Workplan for Phase B in the SA's seven slices (B-0 to B-6, SB-9). Covers every item the SA approval asked for: quiet-state table DDL, RLS and registrations; press-time spell, answer and undo routes; the `quiet` part's shape; the shared module and three guard updates; roll-up order; G-1 reason table; exported interval resolver and lookback reads; push-surface list (the briefing and digest carry no advisor lines today); the flag's env-change record after B-6. Migrations 20261151 (table) and 20261152 (generated cleanup) reserved, both free on the folder, every remote branch and `supabase/held/`. Ten questions for SA. No `console.*` in any touched file. Owner answers OB-8 (copy approved) and OB-9 (pre-switch-on dismissals count) recorded in the requirement |
