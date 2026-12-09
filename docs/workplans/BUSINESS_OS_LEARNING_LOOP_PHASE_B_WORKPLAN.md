# Workplan: Business OS Learning Loop, Phase B

> **Last Updated**: 2026-12-08

**Developer:** Dev
**Requirement:** [BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md) (SA review: Approved with changes, 2026-12-08; owner decisions OB-1 to OB-9)
**Date:** 2026-12-08
**Status:** SA workplan review done 2026-12-08: **approved with changes** (see [SA Workplan Review](#sa-workplan-review)). WR-1 to WR-13 are folded into the slice text below (each marked with its WR id). **B-0: SA code review done, Fix Required (CR-1); CR-1 fixed by Dev, awaiting SA re-review** ([SA Code Review: B-0](#sa-code-review-b-0), [§15a](#15a-implementation-notes)). **B-1: code complete on `fix/learning-loop-phase-b-1` (2026-12-08); SA code review CR-B1-1 to CR-B1-3 fixed; QA passed 2026-12-08** ([QA: B-1](#qa-b-1)); ENV-B0 closed by the owner's decision (§3.4). **B-2: code complete on `fix/learning-loop-phase-b-2` (2026-12-08), SA code review done, Fix Required (CR-B2-1 to CR-B2-3, small); fixed by Dev, awaiting SA re-review** ([SA Code Review: B-2](#sa-code-review-b-2), [§15a](#15a-implementation-notes)). B-3 to B-6 not started.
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

Code constants in `lib/business-os/learning-loop/countedSince.ts`, each citing its PR and deploy (E-11). **Rule (SA CR-B1-2, ruling 10): each date is the first full UTC day after the Ready time of the deploy that put the writer live** (the first UTC day starting at or after it). Round up, never down. A week ending on or before the date is "not measured"; inside the week holding the date, only rows at or after 00:00 UTC of the date count, by each measure's anchor (reaction `created_at` for 1 to 3 and items shown, hold `resolved_at` for 4, the later message's `created_at` for 5, the first enquiry's `created_at` for 6).

**ENV-B0 evidence (Dev, 2026-12-08, read only):** merge commit from `gh pr view`; Ready time = the `success` `updated_at` of the `Vercel – neuronforge` status on that commit (`gh api repos/{owner}/{repo}/commits/<sha>/statuses`). On every one of these commits the `Vercel – agentspilot-prod` status is `success` with "Canceled by Ignored Build Step", and `origin/production` (head `323a30d3`, 2026-12-06) contains none of them: see the ⚠️ note below.

| Source | Counted since | PR | Merge commit | Merged (UTC) | Ready, `Vercel – neuronforge` (UTC) |
|---|---|---|---|---|---|
| Needs-you reactions and exposures (measures 1 to 3, items shown) | 2026-12-09 | #768 (slice 6) | `574a7493` | 2026-12-08 16:26:40 | 2026-12-08 16:32:53 (a first success at 16:28:28 was followed by a second deploy of the same commit; the later one is taken) |
| Held-item reactions (measures 1 to 3) | 2026-12-09 | #771 (slice 7) | `01814337` | 2026-12-08 17:36:51 | 2026-12-08 17:39:15 |
| Needs-you `expired` for `enquiry_unanswered` (measure 3) | 2026-12-09 | #771 (slice 7, C7-2) | `01814337` | 2026-12-08 17:36:51 | 2026-12-08 17:39:15 |
| Advisor reactions (measure 3) | none needed (legacy rows since 2026-09) | | | | |
| Gate decisions, money and quote jobs (measure 5) | 2026-12-09 | #767 (5a) | `378de024` | 2026-12-08 14:36:47 | 2026-12-08 14:38:43 |
| Gate decisions, every other job (measure 5) | 2026-12-09 | #768 (5b) | `574a7493` | 2026-12-08 16:26:40 | 2026-12-08 16:32:53 |
| Holds with a reason (measure 4) | 2026-12-09 | #772 (slice 8: first slice that can hold) | `9b2f56a9` | 2026-12-08 20:17:15 | 2026-12-08 20:19:31 |
| Lead alert claim (measure 6 numerator) | 2026-12-09 | #764 (slice 3) | `b66eceb1` | 2026-12-08 03:16:41 | 2026-12-08 03:19:11 |
| G-1 non-alert records (measure 6) | 2026-12-09 | #774 (B-0) | `3c21177e` | 2026-12-08 22:18:49 | 2026-12-08 22:20:53 |

> ⚠️ **Which deployment is "production" needs DO / TL to confirm.** `.github/ci/vercel-ignore-build.sh` says two Vercel projects build from this repo: a staging project that deploys `main` to its Production target, and a production project that deploys only the release branch (`DEPLOY_ONLY_BRANCH`). On these six commits, `Vercel – neuronforge` built and completed, and `Vercel – agentspilot-prod` skipped. The release branch `origin/production` contains none of the six merges, so if `agentspilot-prod` is the deployment real owners use, **none of these writers is live there yet**, and the dates above hold only for the `main` deployment. The constants follow the `main` deployment (the one that ran the writers). If the measures must describe the release deployment, every date moves to the first full UTC day after the release that carries them, and that is a decision for TL / SA, not a constant to guess now.

> ✅ **Owner decision (2026-12-08, recorded by QA): the counted-since dates stand.** Real owners use the main deployment, Vercel project `neuronforge`. The production-branch project (`agentspilot-prod`) is not the one owners use. So the Ready times above are the right ones, every date stays `2026-12-09`, and ENV-B0 is closed. The ⚠️ question above is answered.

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
- [x] ✅ 1.1 `reactionMeaning.ts`; `attention.ts` imports it; existing tests green
- [x] ✅ 1.2 `minInterval.ts`; `preSendGate.ts` imports it; agreement test
- [x] ✅ 1.3 Admin readers on five repositories; `adminReadMethods` pins
- [x] ✅ 1.4 `weekRange.ts`, `weeklyMeasures.ts`, `doubleContact.ts`, `countedSince.ts` and their tests
- [x] ✅ 1.5 The route and its integration test
- [x] ✅ 1.6 `KNOWN_NON_GATE_IMPORTERS` entry; `npm run test:bos-entitlements` (380 suites, 10,689 tests, green)
- [x] ✅ 1.7 Register row and census in `ADMIN_IDENTIFICATION_AND_ACCESS.md`
- [x] ✅ 1.8 `oneReaderOfHistory` rules 5 and 6
- [x] ✅ 1.9 ENV-B0 counted-since confirmation: dates set by the round-up rule from the `main` deploy's Ready times (§3.4); owner decision 2026-12-08: owners use the main deployment (Vercel `neuronforge`), so the dates stand (§3.4)
- [x] ✅ 1.11 SA code review fixes CR-B1-1, CR-B1-2, CR-B1-3 and review point 9
- [x] ✅ 1.10 (B-0 QA note) the `(result.reason ?? 'threw') as EmailEnquiryAlertReason` cast in `alertOwnerOfEmailEnquiry.ts` replaced by a checked map

### Slice B-2
- [x] ✅ 2.1 `LearningLoopMeasuresSection.tsx` with the range control
- [x] ✅ 2.2 `Fold` in `BusinessOsPanel.tsx` (inside a new seventh section box, `DrawerBox section="learning"`)
- [x] ✅ 2.3 Error-copy table complete (`learningLoopErrors.contract.test.ts`); render test; nav and source checks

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

### B-1 (2026-12-08, Dev, branch `fix/learning-loop-phase-b-1`)

| Item | Note |
|---|---|
| Shared module (SB-4) | `lib/business-os/insight/learn/reactionMeaning.ts` exports `REACTIONS`, `ACTIONS`, `asReaction`, `asAction`, `readRow`, `recommendationTypeOf`, `HELD_GAP_ID`, `itemKindOf` (S-5), `isNeedsYouSend` (S-4), `isNegative`, `isCleanApproval`, `countRun`. Imports only `type { ReactionEvent } from './types'` (pinned). `attention.ts` reads through it; `statsByType` now collects each type's events and runs `countRun` for `negativeRun` and `cleanApprovedRun` (same result as the incremental flags, existing attention and prioritizer tests unchanged and green). `isCleanApproval` is `approved` only: the writer already stores `no_draft` / `unknown` as `approved` (`recordNeedsYouReaction.reactionForDraftOutcome`), so A1-R9 holds without re-reading `draft_outcome` |
| Interval resolver | `lib/business-os/jobs/minInterval.ts`: `minIntervalFor` (gate text) and `measuredIntervalFor` share one private `hoursOf` for `hours` and `sender_constant`. `minIntervalFor` is not literally derived from `measuredIntervalFor`, because `measuredIntervalFor` folds `owner_only` and `never_automatic` into `excluded` while the gate text differs (`'0 seconds'` vs null); the shared `hoursOf` keeps it one number. `preSendGate.ts` imports it and keeps no copy (source test). The unknown-constant log line is unchanged in wording and now comes from the `JobMinInterval` logger |
| Admin readers | Six methods on five repositories, each `.eq('user_id', accountId)`, oldest first with an `id` tie-break, paged at 1,000, an `AdminReadCeilingError` at 20 pages, never a partial list; logs carry the account id and counts. New shared helper `lib/repositories/adminPagedRead.ts` (`ADMIN_READ_PAGE_SIZE = 1000`, `ADMIN_READ_MAX_PAGES = 20`, `ADMIN_READ_ID_CHUNK = 100`, `readAllPages`, `chunkIds`) so the "error at the ceiling" rule is written once. `listAdminEarlierMessagesForEntities` filters messages in the query (`decision in (pass, owner)`, `send_failed_at is null`) and holds ONE 20-page budget across its 100-id chunks. `listAdminContactIdsWithTag` reads `id` only, 100 ids per chunk (`.limit(100)`), refuses more than 20 chunks. `listAdminLeadAlertNotSentForAccount` selects `reason:details->>reason`, no other `details` key. Column constants exported and pinned in `adminReadMethods.guard`; behaviour in the new `learningLoopAdminReaders.test.ts` |
| Reads in the route | Five in parallel (reactions, decisions, enquiry activities, G-1 records, archive cutoff), then two dependent ones (the once-per-entity lookback per job; the tag read on the enquiry contacts). ONE decisions read serves measures 4 and 5: it starts `max(largest hours interval, HOLD_DAYS × 24)` hours before the range (168 h today), which covers the earlier half of an `hours` pair and a hold created before the range but resolved inside it. The lookback reads earlier rows before that start, so the two never overlap (ids are de-duplicated anyway) |
| Measures (6.3) | Measure 1 and 2 population: held items plus Needs-you sends (stored `job_id`); per type by `recommendationTypeOf`. Measure 3: negatives by item kind, each kind `null` in a week before its source started (advisor has no start). Measure 4: holds bucketed by `resolved_at`; `released` over `released` + `released_edited` + `rejected` + `expired`; `superseded` apart; live holds out; a hold under each distinct reason. Measure 5 (`doubleContact.ts`): pairs on `(user_id, job_id, entity_id)` (WR-5), the later message's week; automatic = `decision = 'pass'`; an automatic send after an owner press inside the interval is a double, owner after owner counts nothing; `refuse duplicate_within:*` = prevented. Measure 6: distinct contacts tagged `email-enquiry`, in the week of their first `enquiry_received` in the read; alerted (a `lead_alert_sent` for the contact) and no `threw` record = numerator; else a legitimate skip is out of the denominator, a not-an-enquiry record is out (counted apart from its own record's week), else a miss named `threw` > `send_failed` > `claim_failed` > `unreadable`, or `no_record`. Records with a reason outside the eleven are counted as `unclassifiedRecords`. Measure 6 is `not_measured` for a week starting before the audit archive cutoff (SB-6) |
| Counted since (B2-R8) | `countedSince.ts`: one constant per source with its PR; per measure the latest of the sources it needs. A week ending on or before 00:00 UTC of the date is `not_measured` (never zero). G-1 records: 2026-12-08 (#774 merged 22:13 UTC); every date waits for ENV-B0 |
| Weeks (B2-R5, W-Q6) | `weekRange.ts`: `weeks` mode labels `2026-12-14 to 2026-12-20 (UTC)` plus "This week so far: …"; `from` mode labels `Week 2: … (UTC)`, the first 12 blocks from the date, the last block `, so far` when partial |
| Route | `requireAdmin` first; `invalid_account_id`; then `invalid_range` for: both params, `weeks` outside 1 to 12 or not an integer, a malformed or unreal `from`, a future `from` (UTC date), a **repeated key**, an **unknown key** (`.strict()`); 409 / 500 / 404 as the summary route. One failed read gives `{ status: 'error' }` only for its measures. Response `data: { accountId, range, weeks[], thisWeekSoFar, countedSince, measures }`, where each week carries its six measures and items shown, and the top-level `measures` gives each measure's source status and counted-since date (and measure 6's archive cutoff). Dev-only `details` on 500 |
| G-1 cast (B-0 QA) | `alertOwnerOfEmailEnquiry.ts`: `SERVICE_REASON: Record<NonNullable<LeadAlertResult['reason']>, EmailEnquiryAlertReason>`, so a reason the service gains fails to compile until mapped; a missing (or, at run time, unknown) reason is still `threw`. `LEAD_ALERT_REASON_CLASS` is typed against the same union |
| Guards | `oneReaderOfHistory` rule 5 (only the learning-loop route calls `listAdminReactionsForAccount`), rule 6 (only `reactionMeaning.ts` has a `case 'snoozed' / 'acted' / 'automated'` beside a reaction literal), each with fixtures that fail; `adminReadMethods` (six names in `ADMIN_METHODS`, exact columns); `enforcementPoints` (`KNOWN_NON_GATE_IMPORTERS`, symbols `['isBusinessOsTenant']`). Two guards outside the plan's list had to move: `theOrderReflectsWhatSheDoes.test.ts` pinned `const ACTIONS` inside `attention.ts` (now reads `reactionMeaning.ts` and checks `attention.ts` reads through `asAction`), and `businessOsEntitlements.imports.guard.test.ts` (RC-15) lists the route and its test beside the summary route, because the route passes `businessOsAccountPlanRepository` to the tenant check. `ownerAuditReads.guard` needed no entry: the route reads the archive source key from `ARCHIVE_SOURCES` rather than spelling the table name. `rangeCap` green with no baseline change |
| Register | Row 128 and a Change History row; census from disk 117 handlers = 111 `requireAdmin` + 6 inline + 0 open, 91 files |
| `console.*` | 0 in every touched code file. `docs/admin/ADMIN_IDENTIFICATION_AND_ACCESS.md` names `console.error` 3 times in prose (not code) |
| Not in B-1 | `listAdminMessagesAllAccountsInWindow` and the `null` (all accounts) form of `listAdminEarlierMessagesForEntities` are B-3; rule 7 (quiet state) is B-4 |
| SA CR-B1-1 (fixed) | `leadAlertMeasures` judges each person by their first enquiry: only `lead_alert_sent` activities and G-1 records at or after it and before that person's next `enquiry_received` in the read (no upper bound without one) decide the outcome, in the existing order. Records still count apart in their own week (`notAnEnquiry`, `unclassifiedRecords`). Tests: a `send_failed` first enquiry stays a miss when a later one is alerted (person once, in week 1); an alerted first plus an `already_alerted` second is reached once, in week 1; a `threw` in the second window does not unmark the first; a website-lead alert before the enquiry falls outside it (`already_alerted`, a legitimate skip) |
| SA CR-B1-2 (fixed) | Every `SOURCE_COUNTED_SINCE` date is now the first full UTC day after Ready (2026-12-09 for all eight, evidence in §3.4). New `isCountedAt(since, rowIso)` beside `isCounted`, applied per anchor: reaction `created_at` (1, 2, items shown; measure 3 per kind's own date), hold `resolved_at` (4), the later message's `created_at` through a new optional `countFrom` on `computeDoubleContact` (5; the earlier half may be older; prevented doubles too), the first enquiry's `created_at` (6, and G-1 records counted apart). Test: in the week holding the date, a rightly-skipped enquiry before the date and an alerted one after give 1 / 1, plus the same edge for measures 1 to 5 and items shown. `countedSince.ts` header and §3.4 rewritten |
| SA CR-B1-3 (fixed) | `const AUDIT_ARCHIVE_SOURCE: ArchiveSourceKey = 'audit_trail'` with a corrected comment; `ownerAuditReads.guard` re-run green (admin API files are outside its scope) |
| SA point 9 (done) | The top-level `countedSince` is removed from the response; each measure's date stays in `measures.<m>.countedSince` (the route test pins both) |
| Re-run after the fixes | `lib/business-os/learning-loop/` (3 suites), the route test, `ownerAuditReads.guard`, `oneReaderOfHistory.guard`, `adminReadMethods.guard`, `admin-authz-surface.guard`, `rangeCap.source.guard`, `businessOsEntitlements.imports.guard`: green. `npm run test:bos-entitlements`: 380 suites, 10,689 tests, green |
| Tests run | New: `reactionMeaning.test.ts`, `minInterval.test.ts`, `weekRange.test.ts`, `doubleContact.test.ts`, `weeklyMeasures.test.ts`, `learningLoopAdminReaders.test.ts`, the route's `route.test.ts` (7 suites, 143 tests). Guards and neighbours: all of `lib/business-os/insight/learn/__tests__/`, `lib/business-os/insight/prioritizer/__tests__/`, `lib/business-os/jobs/__tests__/` (gate tests after the move), `lib/business-os/leads/__tests__/`, `alertOwnerOfEnquiry.test.ts`, `ownerAuditReads.guard`, `admin-authz-surface.guard`, all of `lib/repositories/__tests__/` (167 suites, 3,729 tests), `npm run test:bos-entitlements` (380 suites, 10,689 tests): all green. No full suite, no tsc, no build (per instruction) |

### B-2 (2026-12-08, Dev, branch `fix/learning-loop-phase-b-2`)

| Item | Note |
|---|---|
| Placement | A seventh section box, "Learning loop measures", below AI usage and above Account & security (`DrawerBox section="learning"`, purpose line "Weekly learning loop measures for this business, from stored records."). Inside it, the existing `Fold` ("Show / Hide learning loop measures"), closed by default. Same gate as the panel's other sections: a loading line until the panel's two reads settle, the "Not a Business OS account" sentence for a login with no business, otherwise the fold |
| Read on opening | `Fold` gained one optional prop, `onExpandedChange` (additive; its children still stay mounted). The panel holds `isLearningOpen` and passes it to the section, which sends its first GET only when it first becomes true. Closing and re-opening sends nothing; the range control and "Try again" re-read. So the drawer's pin suites see no new request on opening the drawer |
| One parameter | `learningLoopUrl` builds `?weeks=N` or `?from=YYYY-MM-DD`, never both and nothing else (the route is `.strict()` and refuses a repeated key). The default sends `weeks=12` explicitly |
| Range control | "Weeks" label row with Last 4 / Last 8 / Last 12 weeks (`aria-pressed`), a "From (UTC)" date input (`max` = today UTC) and "Show from this date" (disabled while empty, in the future, or already applied). Disabled while a read is in flight. Component state only, not saved (B2-R5) |
| Table | One row per week, the route's `label` as the week cell (`2026-11-30 to 2026-12-06 (UTC)`; From mode `Week 2: ... (UTC)`, last block `, so far`, W-Q6). Columns: Items shown (context, B2-R14), then measures 1 to 6. "This week so far" in its own `tbody` below a heavier rule. Each rate shows `NN%` and `n of d`; denominator 0 shows "no data", never 0%; a `not_measured` figure shows "not measured", never 0; an `error` figure shows "Could not read" in that measure's cells only, plus a notice naming the measure and a "(could not be read)" mark on its counted-since line. Measure 3 shows advisor / Needs you / held, a kind with no start that week as "not measured". Measure 4 shows `superseded N` apart. Measure 5 shows doubles with owner repeats and prevented. Measure 6 shows the route's numerator and denominator exactly, with `filed, skipped, not an enquiry` beside them, never recomputed (SA B-1 note 3) |
| Detail | "Detail by week" behind `ShowMoreList`: per recommendation type for measures 1 and 2 (B2-R7), plus hold reasons, double contact by job and lead alert misses, as static ids only |
| Counted since | One line per measure from `measures.<m>.countedSince` (the top-level duplicate was removed in B-1, point 9); measure 3 per kind (advisor "always counted"); measure 6 adds the audit archive cutoff when there is one |
| States and errors | `readAdminResponse` with `sessionEndedCopy: true` (401 and 403 read as an ended session); `AdminLoading`, `AdminError` with Try again, `AdminEmpty`, `AdminNotice`. `LEARNING_LOOP_ERROR_COPY` covers `invalid_account_id`, `invalid_range`, `platform_account`, `tenant_check_failed`, `not_a_business_os_account`, `Internal server error`; an unreadable body gets the shared fallback, a network failure `ADMIN_NETWORK_ERROR` |
| Never shown | No money (nothing formats an amount), no client name, email, message text or insight title (the local response types have no field for them), no pilot or checkpoint mark, no link. The response types are declared in the component: the Businesses screen imports nothing from `lib/business-os` (source guard) |
| Differs from plan | (1) A new section box was needed to host the fold as "a new section" (6.1), so four frozen drawer tests moved by one: `drawerBox.render.test.tsx` (16 keys, the new sentence), `businessDrawer.layout.render.test.tsx` (`BOXED_SECTIONS` row, seven groups in L-12e), `businessDetail.render.test.tsx` (D-20 list). (2) `Fold` gained `onExpandedChange` (the plan named `Fold` as is; it could not tell a child it opened). (3) Week labels are the route's own `label`, not re-composed through `formatUtcDate`: the route already writes the number and UTC dates (W-Q6), and one wording source avoids drift. (4) The range buttons are a plain row, not a `role="group"`, and the pressed tone is slate, not the filter bar's purple: the drawer's labelled groups are exactly its sections (D-20, L-12e) and it holds no decorative colour (L-9). (5) Error-copy completeness is its own file, `learningLoopErrors.contract.test.ts`, beside `summaryErrors.contract.test.ts`. (6) The new component joins `source.guard.test.ts` `SCREEN_FILES` and the `/admin/users` entry of `layoutFolder.guard.test.ts` |
| Tests run | New: `LearningLoopMeasuresSection.render.test.tsx` (29 tests: through the real panel closed by default and no request until opened, one GET for 12 weeks, none on re-open; happy path labels and every cell; "no data" at 0; "not measured"; counted since; detail; loading; closed sends nothing; one measure in error; Last 4 / 8 and From each send one parameter; future From refused; every route code, 401, 403, unreadable body, network; Try again; empty; no money / pilot / link; source has no `learning_loop_pilot` or `/admin/learning-system`; sidebar unchanged; no em dash) and `learningLoopErrors.contract.test.ts`. Re-run: all of `app/admin/users/__tests__/`, all of `app/admin/components/layout/__tests__/`, `app/__tests__/tailwind-css-escape.guard.test.ts`, `app/admin/components/__tests__/AdminSidebar.nav.test.ts`: 55 suites, 1,626 tests, green. No full suite, no tsc, no build (per instruction); `npx jest --clearCache` after |
| `console.*` | 0 in every touched file (`BusinessOsPanel.tsx`, `drawerFolds.tsx`, `DrawerBox.tsx`, the new component; pinned by `source.guard`) |
| SA code review fixes (CR-B2-1 to CR-B2-3) | **CR-B2-1:** the range buttons are no longer disabled during a read (`readSeq` drops stale replies); "Show from this date" keeps only `!canApply`. New render tests: the pressed button stays enabled, pressed and focused while its read is held, and after it lands; a stale earlier reply landing last does not replace the later range. **CR-B2-2:** unused `LEARNING_LOOP_COPY.thisWeekHeading` removed; the `MEASURE_LABEL` comment now says `MEASURE_ORDER` puts items shown first. **CR-B2-3:** the response types moved to `app/admin/users/types.ts` beside `AccountSummaryPayload`, passive and `LearningLoop`-prefixed; `misses` is now the route's five named keys instead of `Record<string, number>`, so the copy equals the server type. **SA suggestions taken:** measure 6's sub-line reads "counted apart: filed X, skipped Y, not an enquiry Z"; "Show from this date" carries no `aria-pressed` (test added). **Drift check:** `lib/business-os/learning-loop/__tests__/adminLearningLoop.wireTypes.test.ts` assigns `WeekMeasures` and `LearningLoopWeekMeasures`, and `WeekBlock & { measures }` and `LearningLoopWeek`, to each other both ways (the `adminCreditPosition.wireTypes` precedent). Jest does not check types here, so the file is added as one entry to `scripts/typecheck-bos-llm.ts` `SCOPED_DIRS`, where a drift fails with TS2344. The screen source still imports nothing from `lib/business-os`. `npm run typecheck:bos-llm` not run (no typecheck per instruction). Re-run: `app/admin/users/__tests__/`, `app/admin/components/layout/__tests__/`, `app/__tests__/tailwind-css-escape.guard.test.ts` and the wire-types test: 55 suites, 1,598 tests, green; `npx jest --clearCache` after |
| QA B-2 bug 1 and two Low items | **Bug 1 (Medium), fixed by Dev:** "Show from this date" was disabled in the same render it was pressed, because `canApply` also refused the date already applied, so focus dropped to the page body (the CR-B2-1 symptom). `canApply` now checks validity only: a date is entered and it is not after today (UTC). Pressing it again on the same date reads again, as Try again does, and `readSeq` drops any stale reply. **TL ruling following CR-B2-1's rationale; SA to confirm at handover.** New render test: type a date, focus the button, press Enter; it stays enabled and focused while the read is held and after it lands, the GET carries only `from`, and a second press reads again. **Low items:** (1) the wire-types test also pins the top-level `range` (mode both ways against `ResolvedWeeks`, `since` / `until`) and `measures` (same keys both ways; each measure's status and counted-since, server to client, against `MEASURE_COUNTED_SINCE`, plus measure 6's `archiveCutoff`). Counted-since is checked in one direction only, because the server's dates are literal types. Still enforced by `typecheck:bos-llm` (not run), not by Jest. (2) A render test checks that another account key gives a fresh section: its own single GET with `weeks=12` and the default range pressed, not the previous account's range. Re-run: the same four paths, 55 suites, 1,601 tests, green; `npx jest --clearCache` after |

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

### SA Code Review: B-1

**Code Review by SA, 2026-12-08**
**Status:** 🔄 Fix Required (two Medium items, CR-B1-1 and CR-B1-2, and one Low, CR-B1-3; everything else approved)

Read: the B-1 part of the uncommitted diff on `fix/learning-loop-phase-b-1` (the money, payments and translation files in the folder belong to another session and were not reviewed). New: `reactionMeaning.ts`, `jobs/minInterval.ts`, `repositories/adminPagedRead.ts`, `learning-loop/{weekRange,countedSince,doubleContact,weeklyMeasures}.ts`, the route and every new test. Modified: `attention.ts`, `preSendGate.ts`, `alertOwnerOfEmailEnquiry.ts`, the five repositories, `types.ts`, the guards, the register. Ran: the route test, all of `lib/business-os/learning-loop/`, `lib/business-os/jobs/__tests__/`, `lib/business-os/insight/learn/__tests__/`, `lib/business-os/leads/__tests__/`, `theOrderReflectsWhatSheDoes`, `learningLoopAdminReaders`, `adminReadMethods.guard`, `businessOsEntitlements.imports.guard`, `enforcementPoints`, `ownerAuditReads.guard`, `admin-authz-surface.guard`, `rangeCap.source.guard`: 52 suites, 1,187 tests, all green. Jest cache cleared. No tsc, build or full suite (per instruction).

**What is right.**
- **Gate and route order.** `requireAdmin` is the first statement after the correlation id and logger, the same as the summary route, and `admin-authz-surface` is green. Then 400 / 409 (a pure check) / 500 or 404, then the reads. Zod covers the id and the query. The 500 carries `details` only in development. Pino child with `correlationId` and `adminId`. One `info` line with the account id and counts.
- **Read-only, no money, no owner text.** Every repository call is a read. The column constants carry no `title`, `description`, `message`, `inputs`, `origin`, `details` body, name or email, and `adminReadMethods` pins them. The G-1 read projects `details->>reason` only. The labels in the response are type ids, job ids and reason codes. `console.*` is 0 in every touched code file.
- **Tenant scoping.** All six readers are `.eq('user_id', accountId)`, and the account id is admin-chosen, Zod-checked and tenancy-checked before any read. Each is pinned to `app/api/admin/**`, and the one-reader rule 5 pins the reaction reader to this route. Double contact keys on `(user_id, job_id, entity_id)`, WR-5 as ruled, with the two-account fixture.
- **Paging and ceilings.** Each reader orders by time then `id`, pages at 1,000, and returns `AdminReadCeilingError` at 20 pages, never a partial list. The lookback holds one budget across its chunks. The tag read refuses more than 20 chunks before it queries. In the route a ceiling error becomes `{ status: 'error' }` for the affected measures only (tested for each source). `rangeCap` is green with no baseline change. One edge: exactly 20 full pages with nothing after them also errors. That is the conservative direction and is acceptable.
- **SB-4 module.** `reactionMeaning.ts` is pure (its imports are pinned). `attention.ts` reads through it with the same behaviour: `countRun` over newest-first events equals the old incremental flags, and the attention and prioritizer tests are unchanged and green. Rule 6 has fixtures that fail, and its true negative (a tally `case 'snoozed'` with no reaction literal) is right.
- **Measures 1 to 4 against 6.3.** Measure 1 and 2 population is held plus Needs-you sends, keyed on the stored job (S-4). Exposures are excluded. `isCleanApproval = approved` is correct because the writer already maps `no_draft` / `unknown` to `approved`. Measure 3 counts by item kind (S-5) through the shared `isNegative`, and an advisor `snoozed` counts as a dismissal (A1-R1). Measure 4 buckets by `resolved_at`, puts `superseded` apart, leaves live holds out, and counts a two-reason hold under each reason. The 168 h decisions lookback covers a hold created before the range (`HOLD_DAYS` is 3, so four days of margin).
- **Entitlements checklist (`business-os-entitlements`).** ✅ The only importer in the diff is the route, with `['isBusinessOsTenant']` in `KNOWN_NON_GATE_IMPORTERS`, matching its imports exactly. ✅ It is truly not a gate: no `check()` or `decide()`, nothing refused by plan, and a 404 for a non-tenant only. ✅ No tier name or capability id literal. ✅ No capability or `BASE` change, so no snapshot is needed. ✅ No removal. ✅ The Dev reports `npm run test:bos-entitlements` green on the diff (380 suites). QA reruns it on the final diff after CR-B1-1 to CR-B1-3.

#### Code Review Comments

1. `lib/business-os/learning-loop/weeklyMeasures.ts` `leadAlertMeasures`: **CR-B1-1: tie measure 6's outcome to the enquiry it counts.** Today the alert set and each contact's G-1 reasons are pooled across the whole read, while the person is counted in the week of their first enquiry. Two results are wrong:
   - (a) A first enquiry with `send_failed` (claim released), followed by a later enquiry that was alerted, counts as **reached** in the first week. That breaks the 6.5 line "a `send_failed` is a miss".
   - (b) A week's figure depends on which later weeks the range includes.

   **Change:** for each person, take only the `lead_alert_sent` activities and G-1 records created **at or after the first enquiry and before that person's next `enquiry_received` in the read** (no upper bound when there is no next one). Then apply the existing order (alerted and no `threw`, legitimate skip, not an enquiry, miss by name, `no_record`). Records still count apart in their own week for `notAnEnquiry` and `unclassifiedRecords`, as now. Keep the lower edge as the enquiry itself, not earlier: the claim and the G-1 row are written by the run the enquiry starts. A website-lead alert shortly before an email enquiry will then fall outside the window and the person reads as `already_alerted`, a legitimate skip, which is SB-6's meaning. **Tests:** (a) as a fixture → one miss `send_failed` in week 1; a second enquiry with `already_alerted` after an alerted first → reached once, in the first week; a `threw` on the second enquiry's window does not unmark an alerted first. — Priority: **Medium**

2. `lib/business-os/learning-loop/countedSince.ts` and `weeklyMeasures.ts`: **CR-B1-2: a counted-since date is a whole UTC day after the writer was live, and rows before it are not counted (B2-R8, ruling 10).** As built, the check is per week only (`weekEnd > since`). So the week that holds the date counts every row in it, including rows from before the writer shipped. For measure 6 this produces false misses: the claim (#764) existed before G-1 (#774, merged 22:13 UTC), so an enquiry on 2026-12-07 or early on 12-08 that was rightly skipped has no record and reads as `no_record`, a miss.
   - **Change (rule):** every `SOURCE_COUNTED_SINCE` date is the **first UTC day that starts at or after** the production deploy's Ready time. Round up, never down: a part-day before the writer was live is "not measured", never counted. Set `leadAlertNotSent` to **`2026-12-09`** now. ENV-B0 applies the same rule to every other constant (all of them merged on 12-08, so they will most likely become `2026-12-09` too) and records the Ready times.
   - **Change (rows):** inside a counted week, count only anchor rows at or after the measure's date: reaction `created_at` (measures 1 to 3, and for measure 3 the date of each kind), hold `resolved_at` (4), the later message's `created_at` (5; the earlier half may be older), and the first enquiry's `created_at` (6). Write it once (for example `isCountedAt(since, rowIso)` beside `isCounted`).
   - **Test:** a week that holds the date, with one rightly-skipped enquiry before the date (no record) and one alerted after it, gives 1 / 1, not 1 / 2.
   - Update the `countedSince.ts` header and §3.4 so the rule reads "first full UTC day after Ready". — Priority: **Medium**

3. `app/api/admin/business-os/accounts/[accountId]/learning-loop/route.ts:76`: **CR-B1-3: name the archive source explicitly.** `ARCHIVE_SOURCES[0].key` depends on the source's position: a source added ahead of it would silently point the cutoff at another table, and since `[0]` narrows to whatever is first, the type would not catch it. The workaround is also unnecessary: `ownerAuditReads.guard` exempts `app/api/admin/**` already (`isAdminApi`, in `violation()`), so the route may spell it. **Change:** `const AUDIT_ARCHIVE_SOURCE: ArchiveSourceKey = 'audit_trail';` (`ArchiveSourceKey` from `@/lib/archiving/config`), and correct the comment above it. No allow-list entry is needed. Re-run `ownerAuditReads.guard`. — Priority: **Low**

#### Rulings on the Dev's points

1. **`adminPagedRead.ts` as a new shared helper (CLAUDE.md rule 7): approved as a pattern.** No paging helper existed: each repository had its own loop, and `OwnerReactionRepository.listSince` stops at newest-first, which is the opposite rule. A table-free helper module in `lib/repositories/` has precedent (`supabaseErrorCodes.ts`). It writes the "error at the ceiling, never partial" rule once, which is what SB-4 asked for. Conditions: it stays server-only and table-free. It is for admin and measure reads that must be exact, not for owner-facing lists. Existing readers are not retrofitted in this slice. B-3's all-accounts reader uses it.
2. **`minIntervalFor` / `measuredIntervalFor` split over a private `hoursOf`: approved.** The gate's text for `owner_only` (`'0 seconds'`) and the measure's `excluded` are different facts, so the measure cannot be derived from the text. One `hoursOf` keeps the number single. The agreement test over every `JOB_IDS` entry and the "gate keeps no copy" source test hold it. The gate's behaviour is unchanged, and the gate tests are green after the move.
3. **One decisions read for measures 4 and 5, starting `max(largest hours interval, HOLD_DAYS × 24)` before the range: approved.** 168 h today covers the earlier half of every `hours` pair and every hold resolved in range (holds live 72 h). The once-per-entity lookback starts where this read starts, so the two do not overlap, and ids are de-duplicated anyway. If a future `hours` interval or `HOLD_DAYS` grows, the formula follows it.
4. **Narrower `listAdminEarlierMessagesForEntities` (`decision in (pass, owner)`, `send_failed_at is null` in the query) and the chunk limits: approved.** These are exactly measure 5's population, so filtering in the query only cuts rows. One 20-page budget across 100-id chunks matches §3.1. A tag read of at most 20 × 100 ids, with `.limit(100)` per chunk, cannot be cut silently. The `null` (all accounts) form stays in B-3, with WR-5.
5. **The two guard edits outside the plan: both approved.** `theOrderReflectsWhatSheDoes` keeps its intent: the action list is pinned where it now lives, and `attention.ts` is pinned to read through `asAction`. `businessOsEntitlements.imports.guard` (RC-15) must list the route and its test, because the route passes `businessOsAccountPlanRepository` to the tenancy check, the same as the summary route.
6. **Avoiding `ownerAuditReads.guard` through `ARCHIVE_SOURCES[0].key`: not accepted.** Use an explicit typed literal (CR-B1-3). Admin API files are already outside that guard's scope, so no allow-list entry is needed either.
7. **Stricter route validation (`.strict()`, repeated key refused): approved.** Both answer the existing `invalid_range` code, so B-2's error-copy table gains nothing new. A repeated `weeks` or an unknown key is a malformed request, and guessing which value wins would be worse. Note for B-2: the client must send only `weeks` or `from`, with no cache-buster parameter.
8. **The Dev's readings.**
   - **Counted since:** the per-measure "latest of its sources" is approved. The week-level-only check is not: see CR-B1-2.
   - **Measure 5, "automatic = `pass`": approved.** A `pass` is always a send that went through the claim (chaser, agent, advisor stand-in, system). A released hold leaves an `owner` row. So "later is `pass`" is exactly "later is automatic". An automatic send after an owner message inside the interval is a double by 6.3's wording, and if the claim allowed it, the measure is right to show it. Consecutive pairing in time order is the right reading of "pairs".
   - **Measure 6:** distinct people, each in the week of their first enquiry in the read, is approved. A second enquiry from the same person is `already_alerted` anyway, so counting people and counting enquiries give the same rate. But the outcome must be tied to that enquiry: see CR-B1-1. `unclassifiedRecords` is a good tripwire: keep it.
9. **Response shape: approved.** The shape is `data: { accountId, range, weeks[], thisWeekSoFar, countedSince, measures }`, each week carries its seven figures, and `measures` gives each source's status and counted-since date, plus measure 6's archive cutoff. It is enough for B-2 with no second call. See the optimisation note on the duplicated `countedSince`.
10. **The G-1 counted-since date: `2026-12-09`, not `2026-12-08`.** B-0 merged at 22:13 UTC, so on 2026-12-08 most enquiries had no G-1 record, and a skip there would read as a miss. A day-granular constant must round **up** to the first full UTC day after the Ready time. This applies to every source (ENV-B0), and the computation must also drop rows from before the date inside the week that holds it (CR-B1-2).

#### Optimisation Suggestions
- `countedSince` appears twice in the response: top-level `countedSince` (the whole `MEASURE_COUNTED_SINCE`) and `measures.<m>.countedSince`. Keep one, preferably the per-measure one, before B-2 binds to either. Not blocking.
- `ArchiveRepository.getLatestCutoff` reads only `succeeded` runs, while a `partial` run may already have moved rows newer than that cutoff. SB-6 named this method, and no G-1 row can be archived before about March 2027 at 90-day retention, so nothing is wrong today. Record it as a follow-up: before then, take the cutoff from any run that moved rows.
- `measuredIntervalFor` loads three sender modules by dynamic import on every request. That is harmless, but if it ever shows in cold-start time, resolve the intervals once per instance.

#### Code Approved for QA: No, not until CR-B1-1, CR-B1-2 and CR-B1-3 are done
Once the three are in, with their tests green, and ENV-B0 has set the constants by the round-up rule, B-1 goes to QA without another SA pass. SA checks the three against the diff at handover. QA reruns `npm run test:bos-entitlements` on the final diff.

### SA Code Review: B-2

**Code Review by SA, 2026-12-08**
**Status:** 🔄 Fix Required (three small items; no design change)

Reviewed the uncommitted diff on `fix/learning-loop-phase-b-2`: `LearningLoopMeasuresSection.tsx` (new), `BusinessOsPanel.tsx`, `DrawerBox.tsx`, `drawerFolds.tsx`, the two new tests and the five edited tests. Checked against the B-1 route's source and `weeklyMeasures.ts` / `weekRange.ts`, requirement 6.1 and B2-R4 to B2-R7, B2-R13, B2-R14, OB-4, OB-5, and the Admin Layout Standard and follow-ups (BD-11, D-20, L-12e).

**Approved as built:**
- **Response shape.** The local types match `weeklyMeasures.ts` field for field (`NotGiven`, `RateLine`, the seven week figures, `misses` widened to `Record<string, number>`, which is safe for display) and the route's `data` (`range`, `weeks`, `thisWeekSoFar`, per-measure `status` / `countedSince`, measure 6's `archiveCutoff`). No top-level `countedSince` is read (removed in B-1, point 9).
- **The three "nothing" states are kept apart.** `not_measured` reads "not measured" (week and per-kind dismissals, from `null`); a rate with `rate === null` reads "no data", never 0%; a true 0 reads 0. An `error` figure reads "Could not read" in that measure's cells only, with a notice naming it and a mark on its counted-since line; the other measures render.
- **Measure 6.** `numerator of denominator` is the route's own pair; nothing is recomputed from `filed`, skips or "not an enquiry" (SA B-1 note 3). See the wording suggestion below.
- **One parameter per request.** `learningLoopUrl` sets exactly one of `weeks` / `from`, no cache-buster, matching the route's `.strict()` and repeated-key refusal (SA B-1 point 7). A From date after today (UTC) cannot be applied: `max` on the input, plus `draft <= today` in `canApply`, using the same UTC day the route compares against.
- **Read on demand.** The first GET goes out only on the first opening of the fold; re-opening sends nothing; the range control and Try again re-read. Stale replies are dropped by `readSeq`. `BusinessDetail` is keyed by account id, so a different business gets a fresh section.
- **Errors.** `readAdminResponse` with `sessionEndedCopy` for 401 / 403, the shared fallback for an unreadable body, `ADMIN_NETWORK_ERROR` for a network failure, and `LEARNING_LOOP_ERROR_COPY` for all six route codes, kept complete by a contract test that reads the route source.
- **Component rules.** `'use client'` is justified (state, effects, fetch, handlers). No Supabase, no repository, no `lib/business-os` import (source guard), no `console.*`, `cn()` and the shared admin classes and states throughout, parts declared at module level.
- **Never shown.** No amount and no money formatter (B2-R12); no client name, email, message text or `insights.title`, since the types have no field for them, and the detail lines carry only static ids (type, reason, job id, miss reason) (B2-R13); no pilot or checkpoint mark and no link (OB-4, OB-5, 6.1). Items shown sits beside the measures as context (B2-R14).
- **Tests run by SA:** `app/admin/users/__tests__/`, `app/admin/components/layout/__tests__/`, `app/__tests__/tailwind-css-escape.guard.test.ts`: 54 suites, 1,594 tests, green. `npx jest --clearCache` afterwards.

#### Code Review Comments
1. **CR-B2-1** `LearningLoopMeasuresSection.tsx` `RangeControl` (`disabled={disabled}` on the three week buttons, `disabled || !canApply` on "Show from this date"): **while a read is in flight, every range button is disabled, including the one just pressed. A focused button that becomes disabled loses focus to the page body, so a keyboard or screen-reader user who picks "Last 4 weeks" is thrown to the top of the document in a long drawer.** The disable is not needed for correctness: `readSeq` already discards a superseded reply, and `changeRange` ignores the pressed choice. Fix: do not disable the range control while loading (keep `!canApply` on Apply). Add a render test that the pressed button stays enabled, and keeps focus, while the read is held. Priority: **Medium**
2. **CR-B2-2** `LearningLoopMeasuresSection.tsx`: dead code and a wrong comment. `LEARNING_LOOP_COPY.thisWeekHeading` is never used (the route's label already says "This week so far: …"). Remove it. The `MEASURE_LABEL` doc says "'items shown' last, as context", but `MEASURE_ORDER` puts it first, which is the right order (context before the rates). Correct the comment. Priority: **Low**
3. **CR-B2-3** `LearningLoopMeasuresSection.tsx` lines 59 to 144 (the response types): **move them to `app/admin/users/types.ts`, beside `AccountSummaryPayload`.** That file is this screen's home for mirrors of its routes' `data`. A second home inside a component is a new place for the next reader to look (CLAUDE.md rule 7). Keep them passive, in the `business-os-tiers/types.ts` sense: field names and primitives, with no rules. The component keeps the copy, the URL builder and the rendering. Priority: **Low**

#### Rulings on the Dev's points
1. **Seventh `DrawerBox` and the three moved drawer tests: approved.** Requirement 6.1 asks for a new section built from `DrawerBox`, so the box is what the requirement asks for, not scope creep. The moved figures (16 purpose keys, seven groups in L-12e, the D-20 and `BOXED_SECTIONS` lists) are the direct, expected consequence, and each edit says why. The `DrawerSectionKey` union and the `DrawerBox` header comment are updated together. The purpose line is 10 words, inside the DB-3 limit.
2. **`onExpandedChange` on `Fold`: approved; not a new pattern.** It is one optional, additive callback on an existing component: every current caller is unchanged, the children still stay mounted, and the toggle's ARIA is untouched. An optional "tell me when it changed" callback is ordinary React, not an architectural pattern needing rule 7 sign-off. It is the smallest way to give read on demand without lifting `Fold`'s state. Calling the callback with the computed `next` inside the click handler is correct.
3. **Week labels from the route: approved.** The route composes them from UTC dates (W-Q6), including "Week N:" in From mode and ", so far" on a partial block. Composing them again with `formatUtcDate` would give two wordings that can drift. The workplan's "through `formatUtcDate`" is met at the source, and `formatUtcDate` / `formatUtc` are still used for counted-since and the archive cutoff.
4. **No `role="group"`, slate pressed tone: approved.** The drawer's labelled groups are exactly its sections, and that is load-bearing: `focusSectionHeading` takes the closest labelled group, and D-20 / L-12e count them. A labelled group inside the section would break both. Each button names its own range ("Last 4 weeks"), so no group name is lost. The slate pressed tone follows BD-11 / T-6 (no decorative purple in the drawer), and the purple focus ring is the standard `FOCUS_RING`, not decoration.
5. **Separate error contract file: approved.** It is exactly the `summaryErrors.contract.test.ts` pattern WR-11 asked for, in the folder WR-11 named, and it checks that the scan found codes before checking them.
6. **Response types duplicated locally: acceptable as a mirror; the location is not (CR-B2-3).** The screen's source guard, which forbids `lib/business-os` imports, is deliberate, and `weeklyMeasures.ts` sits beside server-side modules. A mirror is the established price of that boundary (`app/admin/business-os-tiers/types.ts`, `app/admin/users/types.ts`). Do not loosen the guard for a type-only import, and do not create a new shared folder. The mirror belongs in `app/admin/users/types.ts`. Drift is caught by the render fixtures today; see the suggestion below for a compile-time check.
7. **Explicit `weeks=12`: approved.** It equals the route's default, makes the request self-describing in logs and tests, and is still exactly one parameter.
8. **Extra detail rows (hold reasons, double contact by job, lead alert misses, unknown-reason records): approved.** B2-R7 sets a floor (per type for measures 1 and 2), not a ceiling. Every added line is a static id plus counts the route already sends (B2-R13). They sit behind the same `ShowMoreList`, so the table is not widened.

#### Optimisation Suggestions
- **Drift check at compile time (optional).** `ts-jest` type-checks test files, so a test may import the lib's `WeekMeasures` (tests are outside the screen's source guard). Two assignments, lib → mirror and mirror → lib, would turn a shape change in `weeklyMeasures.ts` into a red test, instead of a cell reading `undefined` that only a fixture update would catch.
- **Measure 6 sub-line.** "3 of 5" sits directly above "filed 7, skipped 1, not an enquiry 2", which invites subtracting the parts, and the result will not always equal 5 (SA B-1 note 3). Consider wording such as "counted apart: filed 7, rightly not alerted 1, not an enquiry 2", or putting the parts only in the detail list.
- `aria-pressed` on "Show from this date" makes an action button also a toggle, and it is disabled while pressed. Consider dropping it: the unpressed week buttons already show that From is in use. Not blocking.

#### Code Approved for QA: No, not until CR-B2-1 to CR-B2-3 are done
None of the three changes behaviour beyond focus. Once they are in and the three suites above are green, B-2 goes to QA without another SA pass; SA checks them against the diff at handover. QA's manual check should include keyboard use of the range control, which is what CR-B2-1 is about.

---

## QA Testing Report

### QA: B-2

**QA, 2026-12-08**
**Test mode:** full (the B-2 acceptance lines, the CR-B2 fixes, keyboard path), plus regression over the drawer and admin layout suites
**Strategy used:** A (Jest render and contract tests through the real panel, `fetch` stubbed) plus a source read of the diff against the B-1 route; one throwaway render test (user-event Tab / Enter / Space) to check the keyboard path, deleted after the run. D (manual browser check) is owed: see below.
**Focus:** ui, api contract (client against the route's response and refusals), security (no PII / money / links)
**Skipped:** `tsc` / `npm run typecheck:bos-llm` (per instruction: CI's "Type check (Business OS LLM attribution)" type-checks the wire-types file); full suite; build. Manual visual and keyboard check on localhost: **owed to the owner**, to be done by the TL with them.
**Input source:** prompt (TL brief)

#### Fix verification (SA Code Review: B-2)
| Item | In the diff? | Notes |
|---|---|---|
| CR-B2-1 range control not disabled during a read | ✅ | `RangeControl` has no `disabled` prop; week buttons never disabled; Apply keeps only `!canApply`. Render test holds the read and checks the pressed button is enabled, `aria-pressed`, focused, before and after the reply; stale-reply test present. See Bug 1 for the Apply button. |
| CR-B2-2 dead `thisWeekHeading`, wrong order comment | ✅ | `thisWeekHeading` gone; `MEASURE_LABEL` comment now says `MEASURE_ORDER` puts "items shown" first. |
| CR-B2-3 types moved to `app/admin/users/types.ts` | ✅ | `LearningLoop*` types, passive (fields and primitives only), beside `AccountSummaryPayload`; `misses` is the five named keys. Component imports them type-only from `../types`. |
| Suggestion: measure 6 sub-line | ✅ | "counted apart: filed X, skipped Y, not an enquiry Z"; tested. |
| Suggestion: no `aria-pressed` on "Show from this date" | ✅ | Attribute absent; tested. |
| Drift check registered | ✅ | `lib/business-os/learning-loop/__tests__/adminLearningLoop.wireTypes.test.ts` (both-way `Satisfies` for `WeekMeasures` and `WeekBlock & { measures }`) is one entry in `scripts/typecheck-bos-llm.ts` `SCOPED_DIRS` (matched by `startsWith`, same as the four precedents). Not type-checked by QA. |

#### Test Coverage
| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| Section below AI usage, closed by default, no request until opened (6.1, B2-R4) | ✅ | Pass | Through the real `BusinessOsPanel`; other drawer reads settle with zero learning-loop calls |
| First opening reads default 12 weeks; re-opening sends nothing | ✅ | Pass | `weeks=12` only |
| not_measured vs no data vs real 0 (B2-R6) | ✅ | Pass | Matches route: `status:'not_measured'` reads "not measured"; `rate === null` reads "no data" with n; 0 counts read 0; dismissals `byKind` null reads "not measured" |
| Per-measure error isolation | ✅ | Pass | Week cell `status:'error'` reads "Could not read" for that measure only; notice names it; counted-since line marked; no `role="alert"` |
| Measure 6 denominator as sent | ✅ | Pass | `numerator of denominator` straight from the route; parts on a separate "counted apart" line; nothing derived |
| One of weeks / from per request, no cache-buster | ✅ | Pass | `learningLoopUrl` and every captured call carry exactly one parameter (route is `.strict()` and refuses repeated keys) |
| Future From refused | ✅ | Pass | `max={today}` (UTC) plus `draft <= today` in `canApply`; same UTC day the route compares (`utcDate(now)`) |
| Account switch gives a fresh section | ✅ (source) | Pass | `page.tsx` renders `<BusinessDetail key={selected.id}>`, so panel and section remount per account; `read` also depends on `accountId`. No dedicated render test (Edge Case 2) |
| Every route error code has copy | ✅ | Pass | Contract test reads the route source: all six codes have sentences; 401 / 403 session-ended; unreadable body fallback; network sentence; Try again re-reads the same range |
| Keyboard path through the range control | ✅ (jsdom) | Partial | Tab order 4 > 8 > 12 > date input (Apply skipped while disabled); Enter and Space on week buttons re-read and keep focus. Apply disables itself after applying: Bug 1 |
| Per-type detail behind ShowMoreList (B2-R7); items shown as context (B2-R14); this week so far apart (B2-R5) | ✅ | Pass | |
| No money, client text, insight titles, links, pilot marks (B2-R12, B2-R13, OB-4, OB-5) | ✅ | Pass | Rendered text has no currency sign / pilot / checkpoint / `<a>`; types have no field for names, text or titles; labels are static ids |
| No em dash, no `console.*`, no `lib/business-os` import in screen source | ✅ | Pass | 0 em dashes in added lines (the two in `BusinessOsPanel.tsx` / `types.ts` are pre-existing comments); 0 `console.*` in the five touched screen files; source guard lists the new file |
| Manual check in a browser | ⬜ | Owed | Owner, with the TL, on localhost |

#### Issues Found

**Bugs (must fix before commit)**
1. **"Show from this date" disables itself the moment it is used, so keyboard focus is lost after applying a From date** (same class as CR-B2-1). File: `app/admin/users/components/LearningLoopMeasuresSection.tsx` (`canApply` includes `!(range.kind === 'from' && range.from === draft)`; button `disabled={!canApply}`). Severity: Medium.
   - Steps: open the section, type a past date, Tab to "Show from this date", press Enter.
   - Expected: focus stays on a usable control (as CR-B2-1 requires for the week buttons).
   - Actual: `range` becomes `{ from: draft }`, so `canApply` turns false and the focused button becomes disabled in the same render. Throwaway test confirmed `disabled === true` right after applying. jsdom keeps `activeElement` on it, but browsers that apply focus fixup move focus to the body, the CR-B2-1 symptom. SA's CR-B2-1 said "keep `!canApply` on Apply", so the fix needs an SA ruling. Options: drop the "same as current" clause (re-applying the same date only re-reads), or use `aria-disabled` and ignore the click.

**Performance issues:** none found.

**Edge cases (nice to fix)**
1. The wire-types test pins the week figures and the week block, but not the route's top-level `measures` (status / `countedSince` / `archiveCutoff`) or `range`. A rename there would show as `undefined` on the counted-since lines, and only a fixture update would catch it. Low.
2. There is no render test for "account switch gives a fresh section". The guarantee rests on `key={selected.id}` in `page.tsx`, which `source.guard.test.ts` already pins as the only `<BusinessDetail>`. Low.

#### Test Outputs / Logs
- `npx jest app/admin/users/__tests__/ app/admin/components/layout/__tests__/ app/__tests__/tailwind-css-escape.guard.test.ts lib/business-os/learning-loop/__tests__/adminLearningLoop.wireTypes.test.ts`: **55 suites, 1,598 tests, all passed**.
- G8 no-network gate, same paths, `jest.gate.config.js --ci`: 55 suites, 1,598 tests passed. 11 record files, all `{"worker":…}` lines; **0 non-worker lines**.
- Throwaway keyboard test (deleted): `TAB ORDER learning-loop-weeks-4 > learning-loop-weeks-8 > learning-loop-weeks-12 > learning-loop-from-input > BODY`; params `?weeks=12 ?weeks=4 ?weeks=8`; `APPLY disabled after apply = true`; params `?weeks=12 ?from=2026-11-16`.
- `npx jest --clearCache` run; scratch record dir deleted.

#### Final Status
- [ ] All acceptance criteria pass, ready for commit
- [x] Issues found: Bug 1 (Medium) needs an SA ruling and a Dev fix; the manual browser check is owed to the owner

### QA: B-1

**QA — 2026-12-08**
**Test mode:** full (the B-1 acceptance lines, edge cases and error paths), plus regression over the neighbouring suites
**Strategy used:** A (Jest unit tests and source guards), plus B (the route integration test, every repository mocked), plus C (a QA-written probe of the pure modules against hand counts, run with `tsx` from the scratchpad and deleted afterwards), plus the G8 no-network gate. No D: B-1 has no UI.
**Focus:** api (route, measures), security (admin gate, one-account scope, no owner text or money), schema (Zod range)
**Skipped:** the full suite, tsc and build (per instruction). A live read against a real account was skipped too: `.env.local` is the live database, and the fixture hand counts cover the arithmetic.
**Input source:** TL prompt

#### SA fixes, checked against the diff
| Item | Where | Result |
|---|---|---|
| CR-B1-1: measure 6 per person, in the first enquiry's own window | `weeklyMeasures.ts` `leadAlertMeasures`: `inWindow = at >= first && at < next`, applied to both the alerts and the G-1 records; `next` is the person's next later enquiry, else `Infinity`. Then the SB-6 order: alerted without `threw`, then a legitimate skip, then not an enquiry, then the named miss, then `no_record`. Records still count apart in their own week (`notAnEnquiry`, `unclassifiedRecords`) | ✅ As specified. Four tests pin (a), the `already_alerted` second, the `threw` in the second window and the website-lead alert before the enquiry |
| CR-B1-2: dates round up, and rows are cut inside the week by each anchor | `countedSince.ts`: all eight sources are `2026-12-09`, each with its PR, commit and Ready time; `isCountedAt` compares instants, so `+00:00` and `Z` times agree. Anchors: reaction `created_at` for 1, 2 and items shown; each kind's own date for 3; `resolved_at` for 4; the later message for 5, through `computeDoubleContact(…, countFrom)`, including prevented doubles; the first enquiry's `created_at` for 6, and the G-1 records counted apart | ✅ As specified. The 1 / 1 (not 1 / 2) test is present, and so is the same edge for measures 1 to 5 and items shown |
| CR-B1-3: an explicit `'audit_trail'` literal | route line 77: `const AUDIT_ARCHIVE_SOURCE: ArchiveSourceKey = 'audit_trail'`, with the comment corrected. The route test asserts `getLatestCutoff('audit_trail')`. `ownerAuditReads.guard` is green | ✅ |
| Point 9: no top-level `countedSince` | The response `data` is `{ accountId, range, weeks, thisWeekSoFar, measures }`; each `measures.<m>.countedSince` remains. The route test pins `data.countedSince === undefined` | ✅ |

#### Edge cases probed by QA (scratch script, hand counts)
| Case | Result |
|---|---|
| A week before the date gives `not_measured` for 1, 2, 4, 5, 6 and items shown. Measure 3 gives `{ advisor: 0, needsYou: null, held: null }` (advisor has no start) | ✅ |
| An empty counted week gives `ok`, with numerator and denominator 0 and `rate: null` ("no data"), never 0%, and every count 0 | ✅ |
| Measure 6 in the week holding the date (enquiry at 23:59:59.999 on 12-08 not counted; an alerted enquiry at 00:00:00.000 on 12-09 counted through a `+00:00` alert time; a website alert before the enquiry plus `already_alerted` as a skip; `threw` with a kept claim as a miss; an untagged contact out; `no_enquiry` counted apart; an unknown reason as `unclassifiedRecords`; a `no_contact` record before the date not counted) | ✅ 1 / 2, filed 4, skips 1, notAnEnquiry 1, misses.threw 1, unclassified 1 |
| Archive cutoff inside week 1 gives week 1 `not_measured` and week 2 `ok` | ✅ |
| Double contact: the same job and entity under two accounts gives 0; across jobs 0; across entities 0; same key inside 24 h gives 1 (`Z` against `+00:00`); exactly at the interval gives 0; three in a row give 2 consecutive pairs; with `countFrom`, the pair whose later half is before the date is dropped, and the next pair, whose earlier half is older, counts | ✅ |
| `from` more than 12 weeks back gives the first 12 blocks from the date, none partial, `until` the end of block 12; `from` today gives one partial block; `from` 12 weeks and a day back gives 12 blocks ending yesterday | ✅ |
| Ceiling: `readAllPages` returns `AdminReadCeilingError` and no rows at 20 full pages; the chunked lookback shares one page budget; the tag read refuses more than 20 chunks before any query; the route turns any reader error or throw into that measure's `error` only | ✅ Repository tests and route tests |
| Invalid range gives 400 `invalid_range` for: both params, `weeks` 0, 13, 4.5, `abc` or empty, a malformed `from`, `2026-02-30`, a future `from`, a repeated key, an unknown key. A bad id gives `invalid_account_id`. No read happens before any of these | ✅ Route test, 12 cases |

#### Route review
- `requireAdmin(baseLogger)` is the first awaited call. Only the correlation id and the logger are built before it. 401 and 403 are tested with no tenancy call and no read.
- The order is 400, then 409 (`isPlatformAccount`, pure, before the tenancy read), then 500 `tenant_check_failed` (tenancy `null`), then 404 `not_a_business_os_account`. A throw gives 500 with `details` only in development. Each case is tested.
- Read-only: the mocked repositories expose only read methods, and each read runs once per request.
- No owner text: the reaction columns hold no `title`, the activity columns no `title` or `description`, and the decision columns no `inputs`, `origin` or `message`. The G-1 read projects only `details->>reason`, and the contact read selects only `id`. The route test checks the response text for no `amount`, `currency`, `title`, `name`, `email` or `message` key. The labels are recommendation types, detector ids, job ids and reason codes.
- No money: no amount column is selected anywhere in the six readers.
- Every reader is `.eq('user_id', accountId)` on one admin-selected account.
- `console.*` count is 0 in the route and in every new module.

#### Test Coverage
| Acceptance Criterion | Tested? | Result | Notes |
|---|---|---|---|
| 401 / 403 before any read | ✅ | Pass | Route test; `admin-authz-surface.guard` green (handler gated from birth, register row 128) |
| 400 / 409 / 404 / 500 | ✅ | Pass | Route test, incl. the 500 with no internal details |
| The six measures equal a hand count on a fixture | ✅ | Pass | `weeklyMeasures.test.ts` hand-counted week A, plus the QA probe above |
| Empty week is "no data", pre-source week is "not measured" | ✅ | Pass | Unit tests, plus probe |
| One unreadable source affects only its measures | ✅ | Pass | Route test (reactions, a throwing reader, cutoff, lookback) and unit tests (each input null) |
| Ceiling is an error, never partial | ✅ | Pass | `learningLoopAdminReaders.test.ts` |
| Double contact pairs only within one (account, job, entity) | ✅ | Pass | WR-5 test, plus probe (account, job, entity each varied) |
| `from` > 12 weeks, partial week, Monday alignment | ✅ | Pass | `weekRange.test.ts`, plus probe |
| No write method called | ✅ | Pass | Mocks expose reads only |
| No money, no `insights.title` | ✅ | Pass | Column constants pinned by `adminReadMethods.guard`; response key scan |
| SB-4: one reader of history, the gate keeps no interval copy | ✅ | Pass | `oneReaderOfHistory.guard` rules 5 and 6, `reactionMeaning` purity pin, `minInterval` agreement and "no copy" tests, `theOrderReflectsWhatSheDoes` |
| Entitlements registration | ✅ | Pass | `npm run test:bos-entitlements`: 380 suites green |
| G8: no test reaches the network | ✅ | Pass | 0 refusals |

**Happy path confirmed:** the default 12 weeks plus this week so far, with every measure computed and every source `ok`.
**Failure paths confirmed:** 401, 403, 400 (12 forms), 409, 404, 500 (tenancy and throw), each source failing on its own, and the ceiling error.

#### Issues Found

##### Bugs (must fix before commit)
None.

##### Performance Issues (should fix)
None. Five reads run in parallel, then the lookbacks (one per once-per-entity job), then the tag read. All are paged or chunked, with one ceiling.

##### Edge Cases (nice to fix)
1. **Measure 6 at the end of a closed `from` range.** When `from` is more than 12 weeks back, `until` is the end of block 12, not now. The activity and G-1 reads stop at `until`. If an enquiry lands in the last seconds of block 12, the alert or record from its run can fall just after `until`, and the enquiry then reads as a `no_record` miss. The `weeks` mode and any `from` range that reaches today are not affected, because `until` is now. Possible fix: read measure 6's alerts and records to `min(until + a small margin, now)`, still bucketing by the enquiry. Severity: Low.
2. **A zero-length block at an exact boundary.** At exactly 00:00:00.000 UTC on a Monday, `thisWeekSoFar` has `start === end` and reads "so far". The same happens with `from` = today at exactly midnight. It holds no rows, so every figure is zero or "no data". Cosmetic only. Severity: Low.
3. **For B-2: show measure 6's denominator as given, never derive it.** `notAnEnquiry` counts records in their own week, including records with no contact id and records of people who were never filed. So `filed − legitimateSkips − notAnEnquiry` does not always equal `denominator`. The route is right; this is a note for the drawer copy. Severity: Low.
4. **(Informational) The ceiling is exact at 20,000 rows.** A read of exactly 20 full pages is reported as an error even when nothing is cut. That is conservative and matches "never partial". No change needed.

#### ENV-B0
Owner decision, recorded in §3.4: real owners use the main deployment (Vercel project `neuronforge`), so the counted-since dates `2026-12-09` stand. The production-branch project is not the one owners use. ENV-B0 is closed.

#### Test Outputs / Logs
```text
npx jest --ci lib/business-os/learning-loop/__tests__/ "app/api/admin/business-os/accounts/\[accountId\]/learning-loop/" \
  lib/business-os/insight/learn/__tests__/ lib/business-os/jobs/__tests__/ lib/business-os/leads/__tests__/ \
  lib/repositories/__tests__/ lib/business-os/insight/prioritizer/__tests__/ \
  lib/admin/__tests__/admin-authz-surface.guard.test.ts lib/business-os/entitlements/__tests__/ \
  lib/audit/__tests__/ownerAuditReads.guard.test.ts
Test Suites: 273 passed, 273 total
Tests:       6061 passed, 6061 total
(route test + learning-loop/: 4 suites, 75 tests, all PASS)

npm run test:bos-entitlements
Test Suites: 380 passed, 380 total
Tests:       10689 passed, 10689 total

NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>
Test Suites: 273 passed, 273 total
Tests:       6061 passed, 6061 total
record files: 11, refusal lines (non-{"worker"}): 0
```
Afterwards the Jest cache was cleared (`npx jest --clearCache`), and the scratch record dir and probe script were deleted. `git status` matches the starting state apart from this workplan.

#### Final Status
- [x] All acceptance criteria pass — ready for commit
- [ ] Issues found — Dev must address before commit

---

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
| 2026-12-08 | QA: B-2 (issues found) | CR-B2-1 to CR-B2-3, both SA suggestions and the wire-types `SCOPED_DIRS` entry confirmed in the diff. Rendering matches the B-1 route: states kept apart, per-measure errors, measure 6 denominator as sent, one parameter, future From refused, read on first opening, every code has copy. 55 suites / 1,598 tests green; G8 gate 0 non-worker lines. Bug 1 (Medium): "Show from this date" disables itself after applying, so focus is lost (CR-B2-1 class); needs an SA ruling. Manual browser check owed to the owner |
| 2026-12-08 | SA code review: B-2 (Fix Required, CR-B2-1 to CR-B2-3) | Rendering against the route approved: not measured, no data and 0 kept apart; errors per measure; measure 6's denominator as given; one parameter per request; future From refused; read on first opening; no money, owner text, pilot mark or link. CR-B2-1: the range control is not disabled during a read, so focus is not lost. CR-B2-2: remove the unused `thisWeekHeading` and fix the items-shown order comment. CR-B2-3: move the response mirror to `app/admin/users/types.ts`. All eight of the Dev's differences ruled on (all approved; point 6's location changed by CR-B2-3) |
| 2026-12-08 | B-2 implemented | "Learning loop measures" section box below AI usage in the Businesses drawer, closed `Fold`, first GET on first opening, own range control (Last 4 / 8 / 12 weeks or From, one parameter per request), weekly table with n, "no data", "not measured", per-measure errors, this week so far apart, per-type detail, counted since. Error-copy contract and render tests; four frozen drawer tests moved by the seventh section. See §15a |
| 2026-12-08 | QA: B-1 (pass); ENV-B0 closed | CR-B1-1, CR-B1-2, CR-B1-3 and point 9 confirmed in the diff. Six measures checked against hand counts on edge cases (empty week vs not measured, counted-since cut inside the week, measure 6 windows, double contact per account, job and entity, `from` more than 12 weeks back, ceiling errors, 12 invalid-range forms). Route: gate first, 401/403/400/404/409/500, read-only, no owner text, no money. 273 suites, 6061 tests green; `test:bos-entitlements` 380 suites green; G8 gate 0 refusals. No bugs; three Low edge cases. Owner decision recorded in §3.4: owners use the main deployment (Vercel `neuronforge`), so the 2026-12-09 dates stand |
| 2026-12-08 | B-1: SA review fixes and ENV-B0 | CR-B1-1 (measure 6 per person by their first enquiry's own window), CR-B1-2 (counted-since dates rounded up to the first full UTC day after Ready, all 2026-12-09; rows before the date not counted inside its week), CR-B1-3 (explicit typed archive source), point 9 (one `countedSince` per measure). §3.4 carries the ENV-B0 evidence and an open question on which Vercel project is production |
| 2026-12-08 | SA code review: B-1 (Fix Required, CR-B1-1 to CR-B1-3) | Gate, Zod, error format, Pino, read-only, no money or owner text, per-account scoping, paging and ceiling errors, SB-4 module and the entitlements checklist approved. CR-B1-1: measure 6's outcome is tied to the enquiry it counts. CR-B1-2: counted-since dates round up to the first full UTC day after Ready (G-1: 2026-12-09), and rows before the date are not counted in the week that holds it. CR-B1-3: the archive source is an explicit typed literal. Ten rulings on the Dev's points recorded |
| 2026-12-08 | B-1 implemented | Shared `reactionMeaning.ts` (SB-4), `minInterval.ts` moved out of the gate, six paged admin readers erroring at their ceiling, pure `weekRange` / `countedSince` / `doubleContact` (WR-5) / `weeklyMeasures` (incl. `LEAD_ALERT_REASON_CLASS`), `GET /api/admin/business-os/accounts/[accountId]/learning-loop` with its integration test, register row 128, `KNOWN_NON_GATE_IMPORTERS` entry, one-reader rules 5 and 6. B-0 QA's reason cast replaced by a checked map. See §15a |
| 2026-12-08 | QA: B-0 (pass) | All 11 G-1 reasons give one row with `{ reason }` only, sent through `logAndFlush`; WR-6, non-blocking and S3-8 confirmed. G-5 guard mutation-checked against the real tree (it fails on the literal and the constant form) and green with the change removed. 108 suites, 1689 tests green; G8 gate 0 refusals. No bugs; one Low pre-existing edge case (the service-reason cast) noted for B-1 |
| 2026-12-08 | SA code review: B-0 (Fix Required, CR-1) | G-1 and G-5 approved; WR-6 and WR-10 built as ruled. CR-1: the G-1 audit row uses `logAndFlush` with the service instance as its sink, not a bare queued `log()`. Rulings on the three open points recorded. Guard header gains two out-of-scope lines (SA). B-4 migrations renumbered to 20261152 (table) and 20261153 (generated cleanup) because PR #769 claims 20261151 |
| 2026-12-08 | B-0 implemented; WR-1 to WR-13 folded in | WR-1 to WR-13 written into the slice text they belong to (§2.1, §2.2, §2.3, §2.5, §2.6, §2.7, §2.8, §3.5, §5, B-0 to B-6, §13 ENV-B5). `InsightPrioritizer.ts` path corrected to `lib/business-os/insight/prioritizer/`. E-7 corrected per WR-12. B-0 code complete: G-1 audit row per non-alert (WR-6 proof object), `BOS_LEAD_ALERT_NOT_SENT` registered (events, audience, filter group), G-5 per-chain guard (WR-10). See §15a |
| 2026-12-08 | SA workplan review: approved with changes | Every named file and guard checked in the tree. 20261151 and 20261152 confirmed free. Migration plan approved (timing: 20261151 before merge, 20261152 right after the B-4 deploy). W-Q1 to W-Q10 approved (W-Q4 narrowed). Required changes WR-1 to WR-13, among them: `startSpell` avoids the UPDATE + `.or()` + `.select()` 42703 gotcha; `run_from` uses database time; quiet state read only by the GET and the press; My Day filtered in memory; double contact keyed per account; the G-1 `threw` row knows whether ownership was proven. Requirement corrected (S-7, S-8): no advisor lines in the briefing; the dashboard feed is the insights GET |
| 2026-12-08 | Created | Workplan for Phase B in the SA's seven slices (B-0 to B-6, SB-9). Covers every item the SA approval asked for: quiet-state table DDL, RLS and registrations; press-time spell, answer and undo routes; the `quiet` part's shape; the shared module and three guard updates; roll-up order; G-1 reason table; exported interval resolver and lookback reads; push-surface list (the briefing and digest carry no advisor lines today); the flag's env-change record after B-6. Migrations 20261151 (table) and 20261152 (generated cleanup) reserved, both free on the folder, every remote branch and `supabase/held/`. Ten questions for SA. No `console.*` in any touched file. Owner answers OB-8 (copy approved) and OB-9 (pre-switch-on dismissals count) recorded in the requirement |
