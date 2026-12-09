# Workplan: Business OS Learning Loop, Phase B

> **Last Updated**: 2026-12-09 (finalize round)

**Developer:** Dev
**Requirement:** [BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md](/docs/requirements/BUSINESS_OS_LEARNING_LOOP_PHASE_B_REQUIREMENT.md) (SA review: Approved with changes, 2026-12-08; owner decisions OB-1 to OB-9)
**Date:** 2026-12-08
**Status:** **Phase B complete** (Dev, 2026-12-09, finalize round on `fix/learning-loop-phase-b-finalize`, uncommitted; see [§15b](#15b-finalize-round-2026-12-09)). **ENV-B4:** the owner set `ADVISOR_QUIETING_ENABLED` in Vercel production on 2026-12-09; verification pending the next production deploy (the §13 probe). The 36 new detector labels were approved by the owner on 2026-12-09 ([Copy for owner approval (labels)](#copy-for-owner-approval-labels)). SA Code Review: Finalize fixes applied 2026-12-09 (CR-F-1, CR-F-2, the Lows, ruling 2 as OB-13, both suggestions; see §15b). SA re-check of 20261154 approved and QA: Finalize passed (2026-12-09). Open: ENV-B6 (apply 20261154) at ship. History of the slices: SA workplan review done 2026-12-08: **approved with changes** (see [SA Workplan Review](#sa-workplan-review)). WR-1 to WR-13 are folded into the slice text below (each marked with its WR id). **B-0: SA code review done, Fix Required (CR-1); CR-1 fixed by Dev, awaiting SA re-review** ([SA Code Review: B-0](#sa-code-review-b-0), [§15a](#15a-implementation-notes)). **B-1: code complete on `fix/learning-loop-phase-b-1` (2026-12-08); SA code review CR-B1-1 to CR-B1-3 fixed; QA passed 2026-12-08** ([QA: B-1](#qa-b-1)); ENV-B0 closed by the owner's decision (§3.4). **B-2: code complete on `fix/learning-loop-phase-b-2` (2026-12-08), SA code review done, Fix Required (CR-B2-1 to CR-B2-3, small); fixed by Dev, awaiting SA re-review** ([SA Code Review: B-2](#sa-code-review-b-2), [§15a](#15a-implementation-notes)). **B-3: code complete on `fix/learning-loop-phase-b-3` (2026-12-08), SA code review done, approved for QA with one Low item (CR-B3-1) to fold in first** ([SA Code Review: B-3](#sa-code-review-b-3)). **B-4: code complete on the same branch, uncommitted (2026-12-08); SA code review done, approved for QA with conditions CR-B4-1 to CR-B4-3, all folded in by Dev (2026-12-09, see §15a); migrations 20261152 and 20261153 written, not applied** ([SA Code Review: B-4](#sa-code-review-b-4), [§15a](#15a-implementation-notes)). **B-5: code complete on the same branch, uncommitted (2026-12-09); SA code review done 2026-12-09, approved for QA with one Low text fix (CR-B5-1) to fold in first; CR-B5-2 (failed-answer copy) goes to the owner before ship** ([SA Code Review: B-5](#sa-code-review-b-5)). **B-6: code complete on the same branch, uncommitted (2026-12-09); SA code review done 2026-12-09, approved for QA; CR-B6-2 (Low, press-side type-shape check) to fold in before ship; CR-B6-1 (failed Show again copy) goes to the owner before ship** ([SA Code Review: B-6](#sa-code-review-b-6)). ENV-B4 after the B-6 deploy is Ready.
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
    - [Finalize round (2026-12-09)](#15b-finalize-round-2026-12-09)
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

**Answer (same POST).** `actionSchema.action` gains `'quiet_answer'`, with `quietAnswer: z.enum(['not_relevant', 'not_now'])` required for it (a `superRefine`, so the existing actions' shape is unchanged). Order: auth (401) → Zod (400) → `findById(insightId, user.id)` (404, no write) → flag off (409 `quieting_off`) → `quietRepo.answer(user.id, insight.detector_id, answer, now)` → `answered === false` answers 409 `no_open_question` → audit `BOS_ADVISOR_QUIET_ANSWERED` (non-blocking) → `{ success: true, data: { state } }`. *SA ruling on B-4 point 6:* no `hiddenUntil` in the answer. Both done lines are fixed copy, the state follows from the answer, and the date reaches the client only through the next GET's `quiet` (`learnQuiet({ runs: false })`), where B-6's hidden list reads it. `quietRepo.answer` stays `answered: boolean`.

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
| 20261152 | `20261152_advisor_quiet_state.sql` | `supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql`: drop policy, drop table. Header wording (WR-8): "Before ENV-B4 the table is empty. After ENV-B4: **no known undo for data**. Dropping the table discards owners' Not relevant answers (their cards return, which is the fail-open direction). Switch the flag off (ENV-B4 rollback) before any table rollback." | `scripts/precheck-advisor-quiet-state.sql`: table absent; `public.insights`, `public.business_profiles` and `auth.users` present; `business_profiles.user_id` unique (the FK target); no function or policy of that name | `scripts/check-advisor-quiet-state-migration.sql`: table and columns with types and nullability; the four CHECKs; UNIQUE `(user_id, recommendation_type)`; both FKs with their `ON DELETE`; RLS enabled; exactly one policy, `SELECT`, `authenticated`; no write grant to `anon` / `authenticated`; `service_role` has all; no `SECURITY DEFINER` function created. Rows fail before the apply (proved first) | Additive; the deployed code never names the table → **before merge**, after SA code review and the user's diff approval, and **only when the merge is next** (SA CR-B4-1): 20261152, merge, wait for Ready, 20261153 and its checker, **one sitting**. Between the two pastes every cleanup-function path refuses on G-10 / G-18 (admin Danger Zone check and delete, admin delete and anonymise, **self-service account deletion**). Step 0 first: the 20261153 pre-check, read-only, row 1 `ok` |
| 20261153 | `20261153_operator_test_account_cleanup_advisor_quiet_state.sql` (generated by `scripts/generate-test-account-cleanup-sql.ts`, chained on 20261148) | generated: `supabase/SQL Scripts/20261153_operator_test_account_cleanup_advisor_quiet_state_rollback.sql` restores 20261148's function | `scripts/precheck-test-account-cleanup-advisor-quiet-state.sql`: 20261148's version stamp live; 20261152's table present (the generator's apply-order refusal also enforces it) | `scripts/check-test-account-cleanup-advisor-quiet-state-migration.sql`: version stamp, the table in step A, both FKs in the review | After 20261152, **right after the B-4 deploy is Ready, in the same sitting** (SA ruling W-Q14, as 20261146 / 20261148; CR-B4-1: the sitting that pasted 20261152 and merged) |

| 20261154 | `20261154_client_send_decisions_admin_read_indexes.sql` (finalize round; the §16 index follow-up): `(created_at, id)` not partial, and `(job_id, entity_id, created_at) WHERE send_failed_at IS NULL`; no predicate names `decision` (SA finalize CR-F-1) | `supabase/SQL Scripts/20261154_client_send_decisions_admin_read_indexes_rollback.sql`: drops the two indexes, nothing else; no data, so any time | `scripts/precheck-client-send-decisions-admin-read-indexes.sql`: 6 gates + 2 info (table, the six columns, both names free, the Phase A claim index present, **fewer than 100,000 rows**, the size gate the plain non-concurrent build rests on; info: the decision CHECK, the bounded count) | `scripts/check-client-send-decisions-admin-read-indexes-migration.sql`: 7 gates + 2 info; rows 1 to 4 (exact `pg_get_indexdef` of each index, valid and ready) FAIL before the apply; rows 5 to 7 (table, Phase A indexes) ok throughout | Changes no behaviour; the readers are already on `main` → **before or after merge**, independent of any deploy, after SA review and the user's diff approval (`supabase-ops` §4 case 1). ENV-B6 in §13 |

**Migration text test (20261152):** `supabase/migrations/__tests__/advisor-quiet-state.migration.test.ts` (the 20261145 test's shape): single transaction, `IF NOT EXISTS` guards, the CHECK texts, the RLS block, the revokes, no `SECURITY DEFINER` text anywhere, LF line endings, paste-safe (no `into` in prose).

**Migration text test (20261154):** `supabase/migrations/__tests__/client-send-decisions-admin-read-indexes.migration.test.ts`: single transaction, a 1s lock wait before the first CREATE, exactly two `CREATE INDEX IF NOT EXISTS` and nothing else, the window index with no `WHERE`, the lookback predicate exactly `send_failed_at IS NULL`, no predicate naming `decision` (with a failing fixture), the readers' filters read back from the repository, the rollback, the pre-check and checker row counts and exact `pg_get_indexdef` strings, LF, paste-safe.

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
| ENV-B1 | B-4 | **Step 0 (read-only, SA CR-B4-1):** run the 20261153 pre-check (`scripts/precheck-test-account-cleanup-advisor-quiet-state.sql`) before anything is pasted. Row 1 must be `ok` (the 20261148 stamp `b539a94df6677165` is live); rows 2 to 5 read FAIL (the table does not exist yet). **If row 1 fails, stop and apply nothing:** Phase A ENV-5 / ENV-7 are owed first. Then apply 20261152: its pre-check all `ok`, checker rows FAIL first, user pastes, checker all `ok`, Supabase advisors clean for the table. **One sitting with merge, deploy Ready and ENV-B2:** apply only when the merge is next. From this paste until the ENV-B2 paste every path that calls the cleanup function refuses on G-10 / G-18 (fails closed, deletes nothing): the admin Danger Zone check and delete, admin delete and anonymise, and self-service account deletion | production, user-executes the paste | before merge, after SA code review and the user's diff approval, with the merge next | step 0 row 1; the checker |
| ENV-B2 | B-4 | Apply the generated 20261153; this closes the ENV-B1 window (until the build pinning `49ea0b3534cde1b2` is live, the same paths refuse on the stamp instead) | production, user-executes | right after the B-4 deploy is Ready, in the **same sitting** as ENV-B1 and the merge | its checker (11 rows, row 11 the md5 gate); the admin Danger Zone version check passes |
| ENV-B3 | B-4 | Confirm `ADVISOR_QUIETING_ENABLED` absent in Vercel production and preview | read | before merge | Vercel env list |
| ENV-B4 | B-6 | Set `ADVISOR_QUIETING_ENABLED=true` in Vercel **production** (one value, every account), redeploy so the server reads it, record the date | production setting | **after the B-6 deploy is Ready**, never before | Before: the GET on the designated test account answers `quiet.enabled: false`. After: `true`. Then three Dismiss presses on one fixture detector's cards on that account answer `askQuiet` on the third and create one state row; Show again returns it to `shown` (the row stays, with no date; B-6 has no delete) and the type leaves `quiet.types`. The probe fails if `enabled` stays false |
| ENV-B5 | B-5, B-6 (optional, WR-7) | Set `ADVISOR_QUIETING_ENABLED=true` on **one preview deployment only**, for QA | preview setting | after the slice's preview is built, before QA; removed when QA ends | Before: the preview's GET answers `quiet.enabled: false`. After: `true` on the preview and still `false` on production. Only the designated test account is used (a preview reaches the production database); never the chat eval account. Rollback: remove the preview variable |
| ENV-B6 | Finalize (20261154) | Apply `supabase/migrations/20261154_client_send_decisions_admin_read_indexes.sql` (two indexes for the Double contact tile's reads). **Before-state:** the pre-check `scripts/precheck-client-send-decisions-admin-read-indexes.sql`, every gate `ok`, and the checker `scripts/check-client-send-decisions-admin-read-indexes-migration.sql`, rows 1 to 4 `FAIL`. **Rollback:** `supabase/SQL Scripts/20261154_client_send_decisions_admin_read_indexes_rollback.sql`, then the checker reads rows 1 to 4 `FAIL` again. **Optional info, never a gate (SA finalize ruling 1):** a read-only generic-plan `EXPLAIN` of the window read (`begin read only; set local plan_cache_mode = force_generic_plan;` then `PREPARE` and `EXPLAIN EXECUTE`; `rollback;`) | production, user-executes | any time after SA approval of CR-F-1 and the user's approval of the diff, before or after the merge (`supabase-ops` §4 case 1: no code depends on it) | the checker: every gate `ok` |

**Evidence for ENV-B1 step 0 (recorded 2026-12-09):** the coordinator ran a read-only catalog check on production (`begin read only`): the live 8-argument `operator_test_account_cleanup` holds the 20261148 stamp `b539a94df6677165`, not the 20261153 stamp, and `public.advisor_quiet_state` does not exist. So step 0 row 1 reads `ok` today. 20261146 and 20261148 were applied and verified in Phase A (ENV-5, ENV-7), and their pins moved to `APPLIED` in `testAccountCleanupSql.test.ts`. Step 0 still runs at the real apply sitting: this note is not the proof for that day.

Rollback for ENV-B4: remove the variable and redeploy. Quiet rows stay but nothing reads them (`enabled: false`), so every card shows again. Show again (`POST /api/business-os/insights/quiet`) does not read the flag (W-Q10), so after a rollback an owner can still clear a quiet row, although the list itself is hidden while the flag is off.

**Flag plan (B-6, recorded 2026-12-09).** `isAdvisorQuietingEnabled()` stays **off in code** (`parseBooleanFlag(process.env.ADVISOR_QUIETING_ENABLED, false)`); no slice changes that default, and Dev sets no environment value. The switch-on is ENV-B4 only: one platform-wide `ADVISOR_QUIETING_ENABLED=true` in Vercel production, by the owner or DO under `env-change-protocol`, **after the deploy that carries B-6 is Ready** (and after ENV-B1 / ENV-B2, since the table must exist first). Before that, every owner sees exactly what they see today.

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
- [x] ✅ 3.1 Tile id, metrics, rule, vocabulary
- [x] ✅ 3.2 Evaluator wiring (green eligible, lower bound, unavailable)
- [x] ✅ 3.3 All-accounts reader and the health-summary read
- [x] ✅ 3.4 Tile and route tests

### Slice B-4
- [x] ✅ 4.1 20261152 + rollback (WR-8 wording) + pre-check (7 rows) + checker (16 gates + 1 info, every gate FAILs before the apply) + text test
- [x] ✅ 4.2 `AdvisorQuietStateRepository` and its test (WR-1 call shapes pinned; no delete method)
- [x] ✅ 4.3 `quiet` part, `learnQuiet`, types; `quietPart.test.ts` (WR-2, WR-3); `quietIsDisplayOnly.guard` created with the WR-3 rules
- [x] ✅ 4.4 `isAdvisorQuietingEnabled()`; `docs/feature_flags.md` (also `.env.example` and the admin environment catalogue)
- [x] ✅ 4.5 Registrations: descriptors, `businessOwnedTables`, 20260916 array (+ the inbound-FK guard's copy and sha re-pin), export classification
- [x] ✅ 4.6 Generator bump, regenerated 20261153 set + pre-check (5 rows) + checker (11 rows); `no-deletion-paths`, credit-lots L8 and `testAccountCleanupSql` follow the bump
- [x] ✅ 4.7 `oneWriterPerStore` and `oneReaderOfHistory` rule 7
- [x] 4.8 ✅ closed as not applicable to Dev: `npm run test:bos-entitlements` was not needed (no entitlements import or literal is touched in any slice or in the finalize round; its descriptor, owned-tables and migration suites ran directly, see §15a and §15b). ENV-B1, ENV-B2, ENV-B3 are deploy-time steps owned by the owner / DO under `supabase-ops`; Dev ran no SQL against any database

### Slice B-5
- [x] 5.1 Press-time spell in the POST; `quiet_answer` ✅ (2026-12-09, uncommitted on `fix/learning-loop-phase-b-3`)
- [x] 5.2 GET filter (`quietFilter.ts`), My Day exclusion, `quiet` in the response, over-fetch ✅
- [x] 5.3 Hook state and the card's question ✅ (question in a new `QuietQuestion.tsx`, see §15a B-5)
- [x] 5.4 Copy keys (prompt, answers, done, error) ✅ en / he / es exactly as 5.3
- [x] 5.5 Audit events ✅ `BOS_ADVISOR_QUIET_STARTED`, `BOS_ADVISOR_QUIET_ANSWERED`
- [x] 5.6 The four guards and the route tests ✅
- [x] 5.7 Dev confirms `getCorrelatedInsights` rows carry `detector_id` = `correlated_<patternId>` ✅ (`createCorrelatedInsight` writes `correlatedDetectorId(patternId)`; story rows are also in `findActive`'s open set)

### Slice B-6
- [x] 6.1 Undo route and its test (incl. WR-9 type-shape test) ✅ (2026-12-09, uncommitted on `fix/learning-loop-phase-b-3`)
- [x] 6.2 Footer, list, Show again in the card; hook `showAgain` ✅ (list in a new `QuietHiddenList.tsx`, see §15a B-6)
- [x] 6.3 `fallbackTitle` in the GET; `findTitlesByIds` added ✅
- [x] 6.4 Copy keys (footer, list, row, undone); parity test ✅
- [x] 6.5 List of detectors and story types with no static label ✅ (26 of 50 detectors plus all 10 `correlated_*`, listed in §15a B-6)
- [x] 6.6 ✅ ENV-B4: the owner set `ADVISOR_QUIETING_ENABLED` in Vercel production on 2026-12-09. Verification (the §13 probe: `quiet.enabled: true` on the designated test account) is pending the next production deploy

### Finalize round (2026-12-09)
- [x] F.1 ✅ Static `insight.detector.<id>` labels for the 26 unlabelled detectors and all 10 `correlated_*` stories, en / he / es (WR-12 closed); `quietType.test` asserts full coverage. **Copy approved by the owner 2026-12-09 (OB-12)** ([table](#copy-for-owner-approval-labels))
- [x] F.2 ✅ Migration 20261154 (two indexes for the Double contact tile's reads; reshaped per SA CR-F-1, no predicate on `decision`), pre-check, checker, rollback, text test, `.gitattributes` lines. Not applied
- [x] F.3 ✅ A failed Dismiss / Not now / Got it status write answers 500 (SA B-5 ruling 1), flag on or off, logged once
- [x] F.4 ✅ Test gaps: `useInsights` hook tests; QuietQuestion RTL and layout; LiveDashboard empty-carousel guard; undo route development `details`; QuietHiddenList reason keyed on `state`
- [x] F.5 ✅ Docs: this workplan, the requirement status, `BUSINESS_OS_INSIGHTS_MODULE.md` (advisor quieting, held sends), `feature_flags.md`
- [x] F.6 ✅ Owner UI round 2026-12-09 recorded (§15b)
- [x] F.7 ✅ SA Code Review: Finalize fixes: CR-F-1 (index shapes), CR-F-2 (ENV-B6 in §13), the three Lows, ruling 2 (failed-press toast, OB-13), both suggestions (question refocus, hover cue on the four outlined secondaries)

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

### B-3 (2026-12-08, Dev, branch `fix/learning-loop-phase-b-3`)

| Item | Note |
|---|---|
| Tile | `learning_loop_double_contact`, title "Double contact", eighth tile, after Queues. Metrics `doubleContact7d` and `doubleContact24h` (counts, own vocabulary, C-19). One rule `doubleContact.any7d`: `atLeast doubleContact7d 1` → red, "A client was contacted twice for the same thing in the last 7 days". The 24 h figure is shown, not ruled on. Figures: doubles 7 days, doubles 24 h, owner repeats 7 days ("allowed"), prevented 7 days. No link (the per-business figures are in the Businesses drawer; the footnote says so). Counts only: no account id, entity id, row id, owner text or money in the body or the logs |
| Evaluator | In `GREEN_ELIGIBLE` and in `LOWER_BOUND_TILES`. Input `doubleContact?: HealthRead<DoubleContactFacts>`; absent = "Not measured yet" (as tiles 6 and 7). `{ ok: false }` = unavailable. `complete: false` (a read hit its ceiling) = both metrics inexact at 0, so the red rule cannot fire on it and C-18 makes the tile amber |
| Differs from plan: lower-bound words | The plan said "amber with the lower-bound headline". The shared one says "not all calls counted", which names the wrong thing here, so the tile has its own: `DOUBLE_CONTACT_LOWER_BOUND_HEADLINE` "Too many messages to check them all; not proven clear", and its own closing line `OTHERWISE_DOUBLE_CONTACT`. The spend tile's words are unchanged. At the ceiling the figures read "Not counted: too many messages" (exact false): the reader refuses a partial list, so there is no number, not even a minimum |
| Differs from plan: counted since | The tile counts pairs whose later message is on or after `MEASURE_COUNTED_SINCE.doubleContact` (2026-12-09), through `computeDoubleContact`'s `countFrom`, the same edge as measure 5. While that date is inside the 7 days the footnote says "Counted from 2026-12-09 (UTC)."; while it is at or after the window end the tile is "Not measured yet", never green. So until 2026-12-09 00:00 UTC the deployed tile is grey |
| Reads | Started beside the other reads; its failure is its own. Intervals from `measuredIntervalFor` for every `JOB_IDS` entry. Main read `listAdminMessagesAllAccountsInWindow` from `last7dStart` minus the largest `hours` interval (72 h today) to `end`, under its own 5 s deadline with the abort signal. Then, per once-per-entity job, `listAdminEarlierMessagesForEntities(null, job, entities, readFrom)` for the entities seen in the 7 days, in parallel, each under a deadline. Two non-overlapping buckets (`[7d, 24h)`, `[24h, end)`), summed for the 7-day figures. Any non-ceiling failure → unavailable; otherwise any ceiling → amber. Worst case the tile adds two deadlines (10 s) to the page; logged in `reads` |
| Repository | New `listAdminMessagesAllAccountsInWindow({ since, until }, { signal })`: columns `ADMIN_WINDOW_MESSAGE_COLUMNS` (`id, user_id, created_at, job_id, entity_id, sender, decision, reasons, send_failed_at`), `decision in (pass, owner, refuse)`, no account filter (documented), oldest first with `id` tie-break, `readAllPages` (1,000 per page, `AdminReadCeilingError` at 20 pages). `listAdminEarlierMessagesForEntities` takes `accountId: string \| null` (null skips only the `user_id` filter) and an optional `{ signal }`. New row type `AdminWindowMessageRow` in `types.ts`. Logs: counts only (the all-accounts method logs no account id) |
| WR-5 | Pairing stays in `doubleContact.ts` on `(user_id, job_id, entity_id)`. Route tests: the same entity id and job under two accounts inside the interval counts 0, both in the main read and through the all-accounts lookback; the same account's earlier lookback message is a double |
| Guards | `adminReadMethods.guard`: method in `ADMIN_METHODS`, columns pinned, plus two pins: `listAdminMessagesAllAccountsInWindow` is called only from `app/api/admin/health-summary/route.ts`, and only that file passes `null` to `listAdminEarlierMessagesForEntities`. `rangeCap.source.guard`: green, no baseline change. `m5WordingOnly.pin`: the new tile and its two metrics are excluded from the hashed shapes (named in a list with a test that the list is exactly that), so the M-5 hashes are unchanged rather than re-recorded. `evaluateHealth.test`: eight tiles, the tile in `GREEN_ELIGIBLE`, in `quietInputs`, `inputsFor` and the fuzz. `rules.config.test`: tile list. `enforcementPoints`: unchanged (the route imports nothing new from entitlements). `HealthGrid.tsx`: data-driven, untouched |
| Tests run | New `lib/admin/health/__tests__/doubleContactTile.test.ts` (0 → green; 1 → red; ceiling → amber with its headline; unreadable → unavailable; absent and before counted-since → not measured; footnote; vocabulary; no em dash, "OK" or money; isolation). Route tests (15 new in `route.test.ts`): window and signal, red, two accounts, WR-5 twice, lookback double, `send_failed_at` and owner repeat, prevented, counted since, main and lookback ceiling → amber, unreadable and lookback failure → unavailable, counts only, 401 / 403 read nothing. `route.qa-edge.test.ts` gained the two repository mocks only. Repository: null form and the new method in `learningLoopAdminReaders.test.ts`. Ran: all of `lib/admin/health/__tests__/`, `app/api/admin/health-summary/__tests__/`, `app/admin/__tests__/health*`, `lib/business-os/learning-loop/__tests__/`, the B-1 learning-loop route test, all of `lib/repositories/__tests__/` (166 suites, 3,614 tests), `admin-authz-surface.guard`, `tailwind-css-escape.guard`, `enforcementPoints`, `oneWriterPerStore.guard`: all green. No full suite, no tsc, no build (per instruction) |
| SA CR-B3-1 (fixed) | `readDoubleContact` returns complete zeros with the date, without any read, when counted-since 00:00 UTC is at or after `windows.end`; the evaluator shows "Not measured yet". So a ceiling cannot turn the tile amber before it can count, and the page pays nothing for the tile until 2026-12-09. Route test: date in the future, the all-accounts read mocked to a ceiling error, no `client_send_decisions` call and the tile `not_measured`. SA's index follow-up is recorded in §16. Re-run: `lib/admin/health/__tests__/`, `app/api/admin/health-summary/__tests__/`, `app/admin/__tests__/health*`, `lib/repositories/__tests__/`: green |
| `console.*` | 0 in every touched file |

### B-4 (2026-12-08, Dev, branch `fix/learning-loop-phase-b-3`, uncommitted beside B-3: owner ships Phase B together)

| Item | Note |
|---|---|
| Migration 20261152 | `supabase/migrations/20261152_advisor_quiet_state.sql`: one `BEGIN; ... COMMIT;`, header with timing (case 1, before merge, after SA review and the user's diff approval; ENV-B1), order guard (a first `DO $order_guard$` that refuses unless `public.insights`, `public.business_profiles` and `auth.users` exist), pre-check, checker, rollback. Table as §2.1: UNIQUE `advisor_quiet_state_user_type_key (user_id, recommendation_type)`, four CHECKs (`type_length`, `state`, `hidden_until_set` for `quiet_not_now` / `quiet_unanswered`, `hidden_until_null` for `quiet_not_relevant` / `shown`; the plan's one "shape" CHECK is written as two so the checker can name each), `user_id` -> `auth.users` CASCADE, `advisor_quiet_state_business_fk` NOT VALID in a guarded DO block, `insight_id` -> `insights` SET NULL (inline, default name `advisor_quiet_state_insight_id_fkey`; the post-condition refuses if Postgres named it otherwise, because the cleanup review names it). SA's optional index taken: `idx_advisor_quiet_state_insight` partial on `insight_id IS NOT NULL`. RLS on, one owner SELECT policy `TO authenticated`, anon revoked, authenticated write privileges revoked, service role all. No function, no trigger, and the phrase for a definer function appears nowhere in the file (text test). No `into` anywhere in the four files |
| Rollback | `supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql`: drop the policy, drop the table. WR-8 wording verbatim (empty before ENV-B4; after it no known undo for data; Not relevant answers lost, cards return, fail-open; flag off first). Also: roll back 20261153 first (tidiness), keep the flag off |
| Pre-check / checker | `scripts/precheck-advisor-quiet-state.sql` (7 rows: table absent, `insights` and its `id` key, `auth.users`, `business_profiles.user_id` unique, both constraint names free, no policy). `scripts/check-advisor-quiet-state-migration.sql` (17 rows: 1 to 16 gates, 17 info = row count 0). Every gate needs the table, so all 16 read FAIL before the apply (step 2b). Row 16: no non-internal trigger and no `prosecdef` function other than the cleanup function names the table (the cleanup function names it by design after 20261153, so the checker stays valid after ENV-B2) |
| Generated 20261153 | `FUNCTION_MIGRATION = 20261153_operator_test_account_cleanup_advisor_quiet_state`, chained on 20261148; purpose and rollback-consequence lines rewritten; FK review rows `advisor_quiet_state_business_fk` and `advisor_quiet_state_insight_id_fkey` (owner column `user_id`). Regenerated with `npx tsx scripts/generate-test-account-cleanup-sql.ts`: the migration, its rollback, `test-account-cleanup-check.sql`, `test-account-cleanup-delete.sql`, `cleanupFunctionVersion.generated.ts`. Stamp `b539a94df6677165` -> `49ea0b3534cde1b2`. Body md5 (CR stripped) `c11e6a8c1da104525f55cd60ce0aca26`. The body is the 20261148 body plus the step A row and the two review rows, renumbered (pinned by a test). Pre-check `scripts/precheck-test-account-cleanup-advisor-quiet-state.sql` (5 rows: 20261148 stamp live and 20261153 absent, table present, both links present with SET NULL on the insight link, nothing points at the table). Checker `scripts/check-test-account-cleanup-advisor-quiet-state-migration.sql` (11 rows; 5, 6, 7, 8, 9 and 11 FAIL before the paste; row 11 is the md5 operator gate). Timing: right after the B-4 deploy is Ready, same sitting (ENV-B2) |
| Guard registrations the bump needed | `testAccountCleanupSql.test.ts`: new `20261153` describe block (chain, stamp, step A both modes, descriptor, both G-18 rows, G-10 tenancy, not required at apply, body diff, rollback header, checker md5 and row count, pre-check rows, paste safety); `APPLIED_TARGET` re-pinned to the 20261153 sha256 pair; **20261148 moved to `PENDING_PREVIOUS`** beside 20261146 (neither is recorded as applied yet; move both to `APPLIED` once ENV-5 and ENV-7 are recorded); the 20261146 and 20261148 blocks frozen (`PREVIOUS_MIGRATION_FILE` is now 20261148). `no-deletion-paths.guard`: 20261146 named on its own in both allow-lists (built from `INITIAL_FUNCTION_MIGRATION`, R-7) and the previous-slot assertion moved to 20261148. `business-os-credit-lots.migration.test` L8: the 20261148 pair listed by name. `.gitattributes`: one LF line each for the 20261152 four and the 20261153 pre-check and checker |
| Registrations (§2.1) | `descriptors.ts` (reset, `insights`, `user_id`, LEAF, rows, export excluded as activity, notes name all three links), `businessOwnedTables.ts`, the 20260916 `business_owned` array (fresh install), and its hand copy in `testAccountCleanupInboundFk.guard.test.ts` with the file's sha256 re-pinned (`6c62ed68...`). Export: 171 = 39 include + 0 planned + 132 exclude (`exportClassification.test.ts` twice, `classification-baseline.json` count, level and review note, `descriptors.invariant` count). `oneWriterPerStore`: `advisor_quiet_state` -> the repository, plus a failing fixture |
| Repository | `lib/repositories/AdvisorQuietStateRepository.ts` (`new-repository` shape: client injection, service role by default with the reason, `RepositoryResult`, `.eq('user_id', userId)` on every statement, singleton, types in `types.ts`, exported from `index.ts`). `listForUser` (reviewed columns, ordered by type, `.limit(1000)`). `startSpell` (WR-1: insert first; only on 23505, update `.eq('state','shown')`, then if `count === 0` update `.in('state',[quiet_not_now, quiet_unanswered]).lt('hidden_until', now)`; each `{ count: 'exact' }`, no `.or()`, no `.select()`; `started = count === 1`; `run_from` = `runEndsAt` passed through as read; refuses an unparsable `runEndsAt` before any statement). `answer` (only `quiet_unanswered` with `hidden_until > now`; Not now keeps the date, Not relevant sets it NULL; `answered` from `count`). `showAgain` (`shown`, NULL, `run_from = now`; `found` from `count`). No delete method (test: exactly four methods; source has no `.delete(`, `.or(` or `.upsert(`) |
| Quiet part | `learn/types.ts`: `QuietStateValue`, `QuietType`, `QuietPart` (with `runEndsAt`, WR-2), `AttentionPart.quiet?`. `attention.ts`: `AttentionReaders.quietState?` with **no default** (WR-3); read beside the history in the same `Promise.all` only when passed; `quiet` absent otherwise (not null). Exported `learnQuiet(supabase, userId, now, options, readers)` where `readers.quietState` is **required** (W-Q4 as narrowed by WR-3); `{ runs: false }` reads only the quiet state, `{ runsFor: type }` reads the history too and counts only that type. One internal `quietPartFrom` decides for both callers. Runs count ADVISOR rows only (no `gap_id`, and `surface = 'advisor'` or a legacy row with a detector, the `statsByType` reading; OB-1), reactions strictly after the type's `run_from` (whole window with no row, OB-9), through `countRun` / `isNegative`. `runEndsAt[type]` is the newest counted reaction's `created_at` as read (microseconds kept), present only for a run of 1 or more. Read states: quiet unreadable -> `unreadable` / `assume_absent`, one `error` line, `active: null` (fails open); history unreadable -> `partial`, `runByType: null`, `active` kept; `byType`, `byDetector` and `negativeRun` unchanged |
| WR-3 guard | New `lib/business-os/insight/learn/__tests__/quietIsDisplayOnly.guard.test.ts` (the plan named it; it did not exist yet, B-5 extends it with the filter rules): `buildLearned.ts`, `buildBusinessState.ts`, `DetectorEngine.ts`, `app/api/cron/insight-detect/**`, `lib/business-os/briefing/**`, `DailyBriefingDispatchService.ts`, the daily briefing email template and cron import none of `AdvisorQuietStateRepository`, `learnQuiet`, `quietFilter` / `withoutQuiet`, and never name the table; `buildLearned` calls `learnAttention(supabase, userId, now)` with no quiet reader; `attention.ts` builds no default reader. Fixtures prove each rule can fail |
| One-reader rule 7 | `oneReaderOfHistory.guard`: only `attention.ts` reads quiet state, detected as `.listForUser(` in a file that also names the quiet repository, its singleton, its table or `quietState` (`UserMediaRepository.listForUser` exists, so the call alone is not enough); fixtures for both directions |
| Flag | `isAdvisorQuietingEnabled()` in `lib/utils/featureFlags.ts` (`parseBooleanFlag(process.env.ADVISOR_QUIETING_ENABLED, false)`, server-only, no argument, not `use…`); test in `featureFlags.test.ts`; `.env.example`; admin environment catalogue entry and reader map (`catalogue.test.ts`); `docs/feature_flags.md` 1.28.0 (row, table line, section). Nothing reads it in B-4 (B-5 wires the press and the GET). `npm run lint:hooks`: clean |
| Differs from plan | (1) Two hidden-until CHECKs instead of one shape CHECK (same rule; "the four CHECKs" in the SA review now names four constraints). (2) `learnQuiet` takes a fifth argument `readers` with `quietState` required, rather than building the reader inside: the task's W-Q4 wording ("reader passed explicitly, never by default"). B-5's GET and press construct `new AdvisorQuietStateRepository(supabaseServer)` and pass it. (3) `quietIsDisplayOnly.guard` is created here (WR-3) rather than in B-5. (4) The flag also went into `.env.example` and the admin environment catalogue (the `INSIGHT_HYPOTHESES_ENABLED` precedent; `catalogueDrift` expects every reader there). (5) **For B-5:** `answer` returns `answered: boolean` only, as §2.1 says, but §2.2's answer response wants `{ state, hiddenUntil }`. For Not relevant that is known (`quiet_not_relevant`, null); for Not now the date is the spell's, which the route cannot read without `listForUser` (rule 7). Options for B-5: call `learnQuiet(..., { runs: false })` after the answer, or return the date from `answer` with a second, user-scoped read inside the repository. Not decided here |
| Tests run | New: `AdvisorQuietStateRepository.test.ts`, `quietPart.test.ts`, `quietIsDisplayOnly.guard.test.ts`, `advisor-quiet-state.migration.test.ts`, the `20261153` block. Ran: all of `lib/business-os/insight/learn/__tests__/`, `lib/business-os/purge/__tests__/`, `lib/business-os/data-export/__tests__/`, `supabase/__tests__/` (incl. `security-definer-surface`), `supabase/migrations/__tests__/` (incl. `migrationNumberUnique`, credit-lots), `scripts/__tests__/` (incl. `testAccountCleanupSql`, `testAccountCleanupInboundFk`, `inventory-security-definer-functions`), `lib/business-os/test-account-cleanup`, `businessOwnedTables.test`, `lib/repositories/__tests__/` guards (`oneWriterPerStore`, `rangeCap.source`, `adminReadMethods`, `anon-default-repositories`, `mockedRepositoryMethods`, `mutationOrSelect`, `everyMoveNamesWhoMadeIt`, `businessOsEntitlements.imports`), `featureFlags.test`, `lib/admin/environment/__tests__/`, the test-account-cleanup routes and the two account-deletion tests that import the cleanup stamp: all green. `npm run test:bos-entitlements` not run (no entitlements file touched; owed to QA per §3.6). No full suite, no tsc, no build. `npx jest --clearCache` after. No migration applied, no SQL run against any database |
| SA code review fixes (CR-B4-1 to CR-B4-3) and suggestions | **CR-B4-1 (text):** the 20261152 header Timing paragraph, §5 and §13 ENV-B1 / ENV-B2 now say: apply 20261152 only when the merge is next, then merge, wait for Ready, apply 20261153 and run its checker, one sitting; they name the window (every cleanup-function path refuses on G-10 / G-18, including self-service account deletion) and add **ENV-B1 step 0** (the 20261153 pre-check, read-only, row 1 `ok`, rows 2 to 5 FAIL; row 1 FAIL = stop). Pinned in the migration text test. **CR-B4-2:** the policy is `USING ((select auth.uid()) = user_id)`; the text test pins it and refuses the bare form; checker row 13 (`LIKE '%auth.uid()%'`) still matches the stored `( SELECT auth.uid() AS uid)`. **CR-B4-3:** `quietIsDisplayOnly.guard` covers `lib/business-os/chat`, `lib/business-os/bizql` and every `app/api/business-os/chat*` folder (found by name: `chat`, `chat-command`, `chat-v2`, `chat-v4`), with a fixture of a chat file importing `learnQuiet` without any `.listForUser(` call. **Point 6:** §2.2 amended (answer returns `{ state }` only). **Suggestions taken:** `oneWriterPerStore` also scans `hooks/`; the post-condition says "can still read or write"; the 20260916 comment now says the array is kept in step with `BUSINESS_OWNED_TABLES` and the constraint comes from 20261152 (file sha re-pinned in the inbound-FK guard: `470ff59b...`). **Coordinator evidence (2026-12-09, read-only catalog check):** the 20261148 stamp is live and the table is absent; 20261146 and 20261148 moved from `PENDING_PREVIOUS` to `APPLIED` (`PENDING_PREVIOUS` is empty); recorded in §13. `showAgain` on an already shown row is left for B-6 (SA suggestion, its call) |
| `console.*` | 0 in every touched file |

### B-5 (2026-12-09, Dev, branch `fix/learning-loop-phase-b-3`, uncommitted beside B-3 and B-4)

| Item | Note |
|---|---|
| Press (5.1) | `app/api/business-os/insights/route.ts`: `dismiss` / `snooze` keep the repository result and call `quietSpellAfterPress(error, insight, user.id, …)`. Flag off: returns at once (nothing read, nothing written, response byte-identical). Flag on: a failed press write logs and skips; otherwise `learnQuiet(supabaseServer, user.id, now, { runsFor: insight.detector_id }, { quietState: new AdvisorQuietStateRepository(supabaseServer) })` (one paged 90-day history read per press, W-Q9); no spell when `active`, `runByType` or `runEndsAt` is null (fails open, `learnQuiet` logged once), when the type is already effective-quiet, or when the run is under 3; else `startSpell(user.id, type, insight.id, runEndsAt[type], now)` (WR-2). `started` → non-blocking audit `BOS_ADVISOR_QUIET_STARTED` and `{ status, askQuiet: true, recommendationType }`. Any throw is caught, logged once, and the press answers as before. WR-13 comment on the helper. The type and the insight id always come from the row `findById(insightId, user.id)` returned (tenant-isolation-guard) |
| Answer (5.1) | `actionSchema.action` gains `quiet_answer`; `quietAnswer: z.enum(['not_relevant','not_now'])` required for it through a `superRefine` (other actions unchanged). Order: 401 → 400 → `findById` 404 (no write) → flag off 409 `quieting_off` → `answer(user.id, insight.detector_id, …)` → write error 500 (logged, nothing audited) → `answered: false` 409 `no_open_question` → audit `BOS_ADVISOR_QUIET_ANSWERED` → `{ success: true, data: { state } }` (§2.2 as amended, no `hiddenUntil`). A `recommendationType` in the body is ignored |
| GET (5.2) | Flag on: `learnQuiet(..., { runs: false }, { quietState })` once per request, before the card read. Default path: `findActive(user.id, min(limit + activeQuietCount, 50))` only when something is quiet (else exactly `limit`), then `withoutQuiet` right after the read, so projections, outcomes and `markManySurfaced` see only shown cards; `correlatedInsights` filtered on the default path only; My Day gets `{ excludeTypes }`. Response gains `quiet: { enabled, types }` (`types` = `learnQuiet`'s `active`; `enabled: false, types: []` when off; `enabled: true, types: []` when the read failed). Flag off: `getMyDayData(user.id)` with one argument, as before |
| `quietFilter.ts` (5.2) | `withoutQuiet(cards, quietTypes)`, pure (imports only `./rollUp`): own type only; visible set from the not-quiet cards; a quiet card kept when `cardThisBelongsInside(card, visibleNotQuiet)` finds a parent; an empty set returns the same array |
| My Day (5.2, WR-4) | `AutonomousWorkFeed.getMyDayData(userId, { excludeTypes })` and `getPendingInsights(userId, limit, options)`: in-memory filter on the raw row's `detector_id`, after the `handled_by` filter and before mapping; counts follow the filtered list. The `supabase.from('insights')` chain is unchanged (pinned by a recording-client test and a source rule) |
| Hook and card (5.3) | `hooks/useInsights.ts`: `quiet` from the response, `quietPrompt` set only when a dismiss / snooze answers `askQuiet`, `answerQuiet(insightId, answer)` (POST, no refetch), `closeQuietPrompt()` (sends nothing). New `components/business-os/insight/QuietQuestion.tsx`: labelled region focused on open, title + question, exactly two buttons, done line per answer, `role="alert"` error line on a failed save with both buttons kept, a close button labelled with the existing `common.close`. `InsightAdvisorCard` renders it at the top of `.adv-in` when `quietPrompt` is passed (`key={insightId}`); `LiveDashboard` passes the three props |
| Copy (5.4) | The seven 5.3 keys (`insights.quiet.prompt.title`, `.prompt.question`, `.answer.notRelevant`, `.answer.notNow`, `.done.notNow`, `.done.notRelevant`, `.error`) in `en.ts`, `he.ts`, `es.ts`, beside `insights.snoozed`, text exactly as approved; no em dash (tested) |
| Audit (5.5) | `lib/audit/events.ts` (constants + `info` metadata), `eventAudience.ts` (`bos`), `filterOptions.ts` (`BOS_ADVISOR_` → "Business OS Advisor", so they do not fall into "Bos"), `eventAudience.test.ts` count 257 → 259, bos 90 → 92. Entity `settings` (no `insight` entity type exists; quiet is the owner's own display choice), `entityId` = her insight id, details `{ recommendationType, insightId }` (+ `answer`). Non-blocking: `Promise.resolve().then(getInstance().log(...)).catch(log)` |
| Guards (5.6) | New: `lib/business-os/insight/__tests__/quietNeverTouchesNeedsYou.guard.test.ts` (source rule over `NeedsYouCard.tsx`, `lib/business-os/gaps/**`, `app/api/business-os/gaps/**`, `app/api/business-os/held-sends/**`, plus `learnQuiet` unit cases: three Needs-you Not now and three held Don't send give no run, three advisor presses give 3), `quietIsPlatformWide.guard.test.ts` (no `learning_loop_pilot` or pilot list in product code; `isAdvisorQuietingEnabled` takes no argument and reads one env var; the route calls only `isAdvisorQuietingEnabled()`; quiet paths read no env var or account list), `lib/business-os/briefing/__tests__/briefingReadsNoAdvisorCards.guard.test.ts` (S-7 / P-3: briefing files and the `my-day` route read no `insights`, `InsightRepository`, My Day pending insights or digest). Extended (B-4 file, edit needed by B-5): `learn/__tests__/quietIsDisplayOnly.guard.test.ts` gains the filter rules (pure `quietFilter.ts`; only the insights route applies it; only `attention.ts` and that route name `learnQuiet`; My Day reads no quiet state and its query gains no clause; detect cron and `DetectorEngine` never see the filter). Every rule has a fixture proving it can fail |
| Tests (route etc.) | New: `app/api/business-os/insights/__tests__/quietPress.test.ts` (26: flag off ×4 incl. answer 409; third press dismiss / snooze, `run_from` = `runEndsAt`, one audit, history read once as this user, failing audit harmless; no spell for run 2, approval reset, exposures neutral (spell still starts), already quiet, race lost, quiet read failing with one error line, history unreadable, press write failed, spell write failed, Needs-you / held rows; answer both, 409, cross-tenant 404 no write, 500, 401, 400 ×3, bad uuid), `quietGet.test.ts` (12: off unchanged incl. one-arg My Day; on filter, story typing, surfaced mark, over-fetch and 50 cap, My Day `excludeTypes`, lapsed Not now not quiet, `?status=` unfiltered, failing read one error line), `lib/business-os/insight/visible/__tests__/quietFilter.test.ts` (10), `lib/business-os/insight/reporting/__tests__/myDayLeavesQuietOut.test.ts` (4), `components/business-os/insight/__tests__/QuietQuestion.render.test.tsx` (two answers by label, focus, both done lines, close sends nothing, error keeps buttons, copy in three languages, exact text) |
| Tests run (2026-12-09) | All green: `app/api/business-os/insights/__tests__` (6 suites incl. the existing `snoozeBounds`, `automateRefused`, `askingForLessCostsLess`), `lib/business-os/insight/learn` (incl. `oneReaderOfHistory`, `quietIsDisplayOnly`, `quietPart`), `lib/business-os/insight/__tests__`, `lib/business-os/insight/reporting`, `lib/business-os/insight/visible`, the briefing guard, `oneWriterPerStore`, all of `lib/audit/__tests__` (incl. `eventAudience`, `filterOptions`, `ownerVisibility`), `dictionariesStayInStep`, all of `components/business-os/insight/__tests__` and the other suites that read the touched UI files (58 suites, 672 tests in that batch). `npm run lint:hooks`: clean. `npx jest --clearCache` after. No full suite, no tsc, no build (per instruction) |
| Differs from plan | (1) **The press write error is checked but the press response is unchanged:** a failed `dismiss` / `snooze` write is logged and skips the spell (flag on only); the route still answers 200 as today, because the coordinator required no behaviour change with the flag off. Returning 500 on a failed press write is a separate fix if SA wants it. (2) **The question is its own component** (`QuietQuestion.tsx`) rather than inline in the 4,000-line card, and **`LiveDashboard` has one small logic addition:** when the press emptied the carousel (no advisor card left to carry the question), the question renders above `AdvisorIdleCard`. Otherwise the question would vanish with the last card. (3) Audit entity `settings` (no `insight` entity type; adding one needs `ownerVisibility` and SA). (4) `quietIsDisplayOnly.guard` lives in `learn/__tests__/` (where B-4 created it), not `insight/__tests__/` as the B-5 file list says. (5) `BOS_ADVISOR_` filter group added (not in the plan; without it `filterOptions` would show a "Bos" group). (6) After an answer the hook does not refetch: the card is already gone, and `quiet.types` refreshes on the next load (B-6 reads it there). (7) The over-fetched default list is not trimmed back to `limit` after filtering (best effort per W-Q8; story and resolved buckets keep their own limits as before) |
| SA code review fixes (CR-B5-1, CR-B5-2), 2026-12-09 | **CR-B5-1:** the B-5 comment in `lib/audit/events.ts` now says entity `'settings'` (no `insight` entity type), id = her insight. **CR-B5-2 (owner decision OB-10, recorded in the requirement with 5.3 amended):** new key `insights.quiet.answerError` in en / he / es, exact approved text; `QuietQuestion` shows it on a failed answer; `insights.quiet.error` stays for B-6's Show again. The render test pins the exact text in three languages, no em dash, and that a failed answer never says "Nothing was hidden". `dictionariesStayInStep` is a generic key-parity guard, so it covers the new key with no edit; run green. Ran: `QuietQuestion.render`, `dictionariesStayInStep`, `lib/audit/__tests__`, the insights route tests (281 tests, all green); `npx jest --clearCache` |
| B-4 files touched | Only `lib/business-os/insight/learn/__tests__/quietIsDisplayOnly.guard.test.ts` (appended the B-5 rules, header comment updated). No B-4 source changed: `attention.ts`, `types.ts`, `AdvisorQuietStateRepository.ts`, the migrations and `oneWriterPerStore` / `oneReaderOfHistory` are as B-4 left them. `MutateExecutor.ts` and `sendPortalDoor.ts` untouched |
| `console.*` | 0 in every touched file (`route.ts`, `AutonomousWorkFeed.ts`, `useInsights.ts`, `InsightAdvisorCard.tsx`, `LiveDashboard.tsx`, the new files) |

### B-6 (2026-12-09, Dev, branch `fix/learning-loop-phase-b-3`, uncommitted beside B-3, B-4 and B-5)

| Item | Note |
|---|---|
| Undo route (6.1) | New `app/api/business-os/insights/quiet/route.ts` (`new-api-route` shape, W-Q3). Order: 401 → Zod 400 (`recommendationType`: `min(1).max(200).regex(QUIET_TYPE_PATTERN)`; a body that is not JSON is also 400) → `showAgain(user.id, type, now)` → write error 500 (logged with `{ err }`, `details` only in development) → `found: false` 404 `not_found` with no write → `changed: true` audit `BOS_ADVISOR_QUIET_UNDONE` (non-blocking, the B-5 `Promise.resolve().then(log).catch` pattern, entity `settings`, id null, details `{ recommendationType }` only) → `{ success: true, data: { changed } }`. Pino child with `correlationId`. Never reads `isAdvisorQuietingEnabled` (W-Q10; pinned by a new `quietIsPlatformWide` rule). Tenant isolation: the only id it acts on is the session's; every statement is `.eq('user_id', user.id)` |
| `showAgain` on a row already shown (SA B-4 suggestion, taken) | `AdvisorQuietStateRepository.showAgain` now returns `{ found, changed }`. The update is limited to `.in('state', [quiet_not_now, quiet_not_relevant, quiet_unanswered])` (WR-1 shape kept: `{ count: 'exact' }`, no `.or()`, no `.select()`); when it matches nothing, one head-only count (`select('recommendation_type', { count: 'exact', head: true })`, user-scoped) tells "already shown" (`found: true, changed: false`: 200, `run_from` untouched, no second audit) from "no row" (`found: false`: 404). A lapsed Not now row (date passed, not effective) still counts as a change: it becomes `shown` with `run_from = now`, which is harmless |
| WR-9 (6.1) | `QUIET_TYPE_PATTERN` (`^[a-z0-9_:]+$`) and `QUIET_TYPE_MAX_LENGTH` (200, the table CHECK) live in new pure `lib/business-os/insight/visible/quietType.ts`, imported by the route (a route file may export only handlers). `visible/__tests__/quietType.test.ts` walks every detector `DetectorEngine` constructs (50) and every `correlated_<patternId>` (10): all match; a fixture proves the check can fail |
| Labels (6.5, SA condition 1, WR-12, W-Q7) | Order in `quietTypeLabel`: static `insight.detector.<id>` in her language (the provider echoes a missing key, so "has a label" is "did not echo"), then `fallbackTitle`, then the readable type id (underscores and colons to spaces). No new copy key. The GET logs one `warn` per type with no static label and no title. **No static key (WR-12, confirmed by the test's walk): 26 of 50 detectors**: `toil_manual_booking_entry`, `sys_automation_unadopted`, `conv_abandoned_bookings`, `ret_client_base_drift`, `agents_stopped`, `cash_booking_unpaid`, `cash_work_unbilled`, `biz_stopped_together`, `cash_cancelled_unrefunded`, `conv_decline_reason`, `ret_cancel_pattern`, `cash_income_drop`, `cash_client_concentration`, `conv_quote_acceptance_drop`, `web_mobile_conversion_gap`, `web_page_no_conversions`, `ret_package_ending`, `ret_reschedule_churn`, `cash_cards_expiring`, `pricing_discount_abuse`, `web_link_not_converting`, `web_link_dead_destination`, `conv_no_next_step`, `cash_revenue_at_risk`, `conv_stage_dropoff`, `conv_service_rate_drop`; **and all 10 stories**: `correlated_funnel_breakdown`, `correlated_revenue_at_risk`, `correlated_retention_crisis`, `correlated_pipeline_stall`, `correlated_capacity_mismatch`, `correlated_service_health`, `correlated_website_crisis`, `correlated_cash_flow_warning`, `correlated_pricing_issue`, `correlated_ops_inefficiency`. Each is covered by `fallbackTitle` |
| `fallbackTitle` in the GET (6.3) | `withFallbackTitles` in `app/api/business-os/insights/route.ts`: only when something is quiet (flag on), one batched `InsightRepository.findTitlesByIds(user.id, ids)` over the state rows' `insight_id`s (tenant-isolation-guard: the FK proves existence, not ownership, so the read is hers only and another business's id returns nothing). New repository method: `.select('id, title').eq('user_id').in('id', unique).limit(n)`, empty list reads nothing, errors returned. A failed or throwing read logs one `error` and leaves every `fallbackTitle: null` (the list still shows). `quiet.types` entries are `QuietType & { fallbackTitle }`; `learn/types.ts` is unchanged |
| Hook, card, dashboard (6.2) | `hooks/useInsights.ts`: `QuietTypeInfo.fallbackTitle?`, `showAgain(type)` (POST to the undo route; on success `fetchInsights()` then true; on failure false and no reload). New `components/business-os/insight/QuietHiddenList.tsx`: renders nothing with no types (so nothing with the flag off); footer "{count} kinds of advice hidden" (`_one` / `_other`) and a "Show list" button (`aria-expanded`, `aria-controls`); the list is a labelled region that takes focus when opened; rows by reason ("Hidden until {date}", `toLocaleDateString(language, timeZoneOptions(...))`, so the business clock decides the day; "Hidden: not relevant" for `quiet_not_relevant`); each Show again names its type through `aria-describedby`; success shows `insights.quiet.undone` (`role="status"`, kept on screen even when the last row leaves); failure shows `insights.quiet.error` (`role="alert"`) on the row and keeps it. `InsightAdvisorCard` takes `quietTypes` / `onShowAgain` (optional) and renders the list at the end of `.adv-in`; `LiveDashboard` passes them and **also renders the list under `AdvisorIdleCard`**, so an owner who has quieted every kind of advice can still bring one back |
| Copy (6.4) | `insights.quiet.footer_one`, `.footer_other`, `.showList`, `.list.title`, `.row.until`, `.row.notRelevant`, `.row.showAgain`, `.undone` in en / he / es, exactly as 5.3 (the 5.3 key `insights.quiet.footer` (one / other) written as the files' `_one` / `_other` pair, as §12 says). `insights.quiet.error` (added in B-5) is the failed Show again line. No em dash; the Hebrew is passive or infinitive (מוסתר, יוצגו, להציג). `dictionariesStayInStep` covers parity with no edit |
| Audit | `BOS_ADVISOR_QUIET_UNDONE` in `events.ts` (constant + `info` metadata), `eventAudience.ts` (`bos`); `BOS_ADVISOR_` filter group from B-5 covers it. `eventAudience.test.ts` 259 → 260, bos 92 → 93 |
| Tests | New: `app/api/business-os/insights/quiet/__tests__/route.test.ts` (23: 401; 400 ×8 shapes + non-JSON; 404 no row and 404 for another owner's type with her row byte-identical; happy path `shown` / NULL / `run_from` = now, one audit with the type only; each of the three quiet states ends; already shown 200 no-op with no second audit; only her row for that type changes; flag absent and `false` both work; write failure 500 with no details; audit failure harmless; acceptance: after Show again the three earlier passes do not count and three new ones do, through the real `learnQuiet`). The route and the real repository run against an in-memory table that honours `.eq` / `.in`. `app/api/business-os/insights/__tests__/quietHiddenListTitles.test.ts` (8: one batched user-scoped read, titles attached, another owner's id untitled, W-Q7 one warn, failing / throwing read fails open with one error, nothing quiet no read, flag off no read). `lib/business-os/insight/visible/__tests__/quietType.test.ts` (WR-9 walk, label order in en / he / es, server check agrees with every dictionary, every detector and story gets a non-empty label, WR-12 split). `lib/business-os/insight/repository/__tests__/findTitlesByIds.test.ts` (3). `components/business-os/insight/__tests__/QuietHiddenList.render.test.tsx` (nothing with no types; singular / plural; Show list focus and aria; rows by reason with a date that crosses midnight in Asia/Jerusalem; label order; Show again success, done line kept after the last row leaves, failure keeps the row and can retry; Hebrew RTL; exact copy in three languages, no em dash). Changed: `AdvisorQuietStateRepository.test.ts` (showAgain: quiet-state filter, already shown, failed follow-up count), `quietIsPlatformWide.guard.test.ts` (the three B-6 files in `QUIET_PATHS`; the undo route never reads the flag), `eventAudience.test.ts` (counts) |
| Tests run (2026-12-09) | All green: the B-6 tests above; `app/api/business-os/insights` (all 8 suites incl. B-5's `quietPress`, `quietGet`); `lib/business-os/insight/visible`; `lib/business-os/insight/learn` (incl. `oneReaderOfHistory`, `quietIsDisplayOnly`, `quietPart`); `lib/business-os/insight/__tests__` (incl. `quietIsPlatformWide`, `quietNeverTouchesNeedsYou`, `noPerInsightDelete`); `lib/business-os/insight/repository/__tests__`; `lib/business-os/insight/detectors/__tests__`; `lib/business-os/insight/reporting`; the briefing guard; `oneWriterPerStore`; `rangeCap.source`; `admin-authz-surface`; `dictionariesStayInStep`; all of `lib/audit/__tests__`; all of `components/business-os/insight/__tests__` (94 suites, 1,206 tests in the guard batch; 14 suites, 190 tests in the B-6 batch). `npm run lint:hooks`: clean. ESLint on the new files: clean. `npx jest --clearCache` after. No full suite, no tsc, no build. No SQL, no DB write |
| Differs from plan | (1) **Response of the undo route** is `{ success: true, data: { changed } }`, not bare `{ success: true }`, so the already-shown no-op is visible to a caller and to tests. (2) **`showAgain` returns `{ found, changed }`** (B-4 repository and its test edited) to take the SA B-4 suggestion; the plan's `found` alone could not tell "already shown" from "changed". (3) **Audit `entityId` null** (the plan's B-5 pattern used the insight id; the undo is keyed on a type and has none). (4) **The list is its own component** (`QuietHiddenList.tsx`) and **also renders under the idle card** in `LiveDashboard` (one small logic addition, as B-5's question): without it an owner whose every card is quiet would have no way back. (5) **The type pattern lives in `visible/quietType.ts`** with the label helpers, not inline in the route, so the WR-9 test checks the same constant the route uses. (6) **W-Q7 has no family label step**: the coordinator's B-6 brief and the SA ruling on W-Q7 say readable type id plus one `warn`; no family mapping exists to read. (7) The 5.3 key `insights.quiet.footer` (one / other) is written as `footer_one` / `footer_other`, as §12 planned |
| B-5 files touched (QA is testing B-5) | `app/api/business-os/insights/route.ts` (GET: `withFallbackTitles` and the `quiet.types` value; imports; no press or answer change), `hooks/useInsights.ts` (`fallbackTitle?` on `QuietTypeInfo`, `showAgain`, returned), `components/business-os/insight/InsightAdvisorCard.tsx` (two optional props, one render line, one import), `components/business-os/insight/LiveDashboard.tsx` (two values from the hook, two props, the list under the idle card, one import), `lib/business-os/insight/__tests__/quietIsPlatformWide.guard.test.ts` (B-6 paths and the W-Q10 rule), `lib/audit/events.ts` / `eventAudience.ts` / `__tests__/eventAudience.test.ts` (the new event). B-4 files: `lib/repositories/AdvisorQuietStateRepository.ts` and its test (`showAgain`). B-5's `quietGet.test.ts` is unchanged and green (its InsightRepository mock has no `findTitlesByIds`, so its flag-on cases take the fail-open path). `QuietQuestion.tsx`, `quietFilter.ts`, `AutonomousWorkFeed.ts`, `attention.ts`, `learn/types.ts` untouched. `MutateExecutor.ts` and `sendPortalDoor.ts` untouched |
| `console.*` | 0 in every touched file |
| SA code review fixes (CR-B6-1, CR-B6-2) and suggestions, 2026-12-09 | **CR-B6-1 (owner decision OB-11, recorded in the requirement's decisions and Change History, 5.3 row amended):** `insights.quiet.error` reworded in place, no new key: en "That didn't save. This kind of advice is still hidden. Please try again.", he "השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב.", es "No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo." The header comments in `QuietHiddenList.tsx` and `QuietQuestion.tsx` updated; the exact-text assertions in `QuietHiddenList.render.test.tsx` (now also pins the key in all three languages) and `QuietQuestion.render.test.tsx` (en, he, es lists) updated. **CR-B6-2:** `quietSpellAfterPress` starts no spell when `!QUIET_TYPE_PATTERN.test(type) \|\| type.length > QUIET_TYPE_MAX_LENGTH` (checked before any read; one `warn`; the press answers as before), so no type can be hidden that Show again could not reach; two cases in `quietPress.test.ts` (bad shape, 201 characters: 200, no quiet read, no spell, no audit, one warn). **Tidy:** `quietGet.test.ts` mock gains `findTitlesByIds` resolving `{ data: [], error: null }`, so its flag-on cases no longer take the fail-open path. **Suggestion taken:** `useInsights.showAgain` reloads after a 404 (the row is gone), so it leaves the list; it still returns false, so the row shows the error line until the reload drops it. Ran: `app/api/business-os/insights` (all 9 suites), both quiet render tests, `dictionariesStayInStep`, `quietIsPlatformWide`, `quietIsDisplayOnly`, `oneReaderOfHistory`, `lib/business-os/insight/visible` (17 suites, 233 tests, green); `npm run lint:hooks` clean; `npx jest --clearCache` after |
| Owed | ENV-B4 (task 6.6), by the owner or DO, after the deploy carrying B-6 is Ready (§13 flag plan). QA: the §12 acceptance lines, on fixtures or one preview via ENV-B5 with the designated test account only |

### 15b. Finalize round (2026-12-09)

Dev, on `fix/learning-loop-phase-b-finalize` in the main workspace, uncommitted. No worktree, no stash, no DB access, no commit.

| Item | Note |
|---|---|
| **Owner UI round 2026-12-09** (owner-requested, already in the tree before this round, kept as is) | `QuietQuestion.tsx`: the words and the two answers in one row (wrapping under the words on a narrow screen); "לא רלוונטי" the Needs-you filled primary, "לא עכשיו" the Needs-you outlined secondary (transparent, `1px solid var(--v2-border)`). `InsightAdvisorCard.tsx`: "לא עכשיו" / "הבנתי" outlined, no longer muted text. `QuietHiddenList.tsx`: "להציג שוב" outlined, no longer a filled primary per row; the list heading hidden when no row is left (it stays in the DOM, unseen, as the region's label). `hooks/useInsights.ts`: a successful Show again closes an open question banner about the **same** type ("hidden for 30 days" is no longer true), never another type's. `oneDashboardOneButton.guard.test.ts` follows the card's new secondary. The long comment above the card's secondary was rewritten by the coordinator (it now reads "OUTLINED, NEVER FILLED"), so it agrees with the code (SA finalize Low 4) |
| WR-12 closed (F.1) | 36 new keys in each of `lib/business-os/translations/{en,he,es}.ts`, right after `insight.detector.pricing_intro_offer_stuck`: the 26 detectors listed in §15a B-6 and the 10 `correlated_<patternId>` stories. Each is a short noun phrase naming the kind of advice, from the detector's own `name` and `description` (the stories mostly reuse the existing `insight.pattern.*` wording; `website_crisis` reads "Website Not Converting" and `ops_inefficiency` "Operations Inefficiency", because "Website Crisis" overstates and the pattern key says "Efficiency" for an inefficiency). No em dash; Hebrew is noun phrases and passive forms, no gendered verb; Spanish uses "tú" ("tu clientela"). `quietType.test`: WR-12 now asserts every detector and story has a static label, non-empty in all three languages and answered as `static`; no em dash; no "usted / su / sus" in Spanish; a fixture proves the check can fail. Tests that used `correlated_pipeline_stall` or `web_link_dead_destination` as "unlabelled" now use ids no dictionary knows (`some_future_detector`, `correlated_some_future_story`); the W-Q7 path and the title fallback are unchanged and still reached by a type added later. `quietType.ts` header notes the coverage. `dictionariesStayInStep` green |
| Index for the Double contact reads (F.2) | `supabase/migrations/20261154_client_send_decisions_admin_read_indexes.sql`: `idx_client_send_decisions_admin_window (created_at, id)`, not partial, and `idx_client_send_decisions_admin_lookback (job_id, entity_id, created_at) WHERE send_failed_at IS NULL` (reshaped per SA CR-F-1: no predicate names `decision`, which is filtered on the heap; a cached generic plan could not prove a parameter-valued `decision = ANY($1)` implies a partial predicate, while `send_failed_at IS NULL` is a literal and is proven under any plan). `CREATE INDEX IF NOT EXISTS`, one `BEGIN; ... COMMIT;`, `SET LOCAL lock_timeout = '1s'` first, order guard and post-condition `DO` blocks. Plain, not CONCURRENTLY: the table is Phase A's (20261145), recorded by SA at B-3 as "a day old and small", so the build takes milliseconds; the pre-check's row 6 refuses at 100,000 rows or more (bounded count), which sends the plan back to the SA. Number 20261154 checked free in `supabase/migrations/`, `supabase/held/` and every local `origin/*` ref (no fetch). `migrationNumberUnique` scans the folder, so no registration is needed. `.gitattributes`: four LF lines appended under a comment; line 2 byte-identical. Text test `client-send-decisions-admin-read-indexes.migration.test.ts` (28): files, number, paste safety, the two exact statements, the window index with no `WHERE`, the lookback predicate exactly `send_failed_at IS NULL`, **no predicate naming `decision`, with a failing fixture**, nothing else (no function, grant, policy, trigger, ALTER, DROP, write, CONCURRENTLY, UNIQUE), lock wait before the first CREATE, header timing, the readers' filters read back from `ClientSendDecisionRepository.ts`, rollback drops exactly two, pre-check (6 gates, 2 info; the decision CHECK is info only) and checker (7 gates, 2 info) read-only, exact `pg_get_indexdef` strings in the checker |
| Failed press write (F.3, SA B-5 ruling 1) | `app/api/business-os/insights/route.ts`: `dismiss` (which "Got it" also posts) and `snooze` check the repository's `error` right after the write and return `pressNotSaved(...)`: 500, `{ success: false, error: 'Could not save that. Please try again.', details }` with `details` only in development, one `error` log with `{ err, userId, insightId, action }`. Same with the flag on or off. The success log and the quiet spell are after the check, so a failed press logs once and reads no quiet state. `quietSpellAfterPress` lost its `writeError` parameter and branch (now unreachable). The hook already treats `success: false` as a failure: `runAction` returns false, the card stays and the "Hidden for a week" toast does not show. Tests in `quietPress.test.ts` (new describe "a press that did not save": flag on and off for Dismiss and Not now, no details, one error line, no quiet read, no audit; development `details`; a saved press still 200), and the old "the press answers as before" case now expects 500 |
| Test gaps (F.4) | New `hooks/useInsights.test.tsx` (16): the question opens only on a Dismiss / Not now answered with `askQuiet` and a type, never on `run`, a missing type or a refused press; `answerQuiet` true when saved, false on refusal and on a network error, no reload; `showAgain` reloads on success and on 404, returns false with no reload on 500 and on a network error, closes the same-type question on success and leaves another type's (and leaves it on failure). `QuietQuestion.render.test.tsx`: Hebrew renders `rtl` with the Hebrew labels (QA B-5 edge case 2), English `ltr`, the one-row layout (title and button group share one wrapping flex row), primary filled and secondary outlined (rendered where jsdom can see it, the `var(...)` tokens pinned on the source, because jsdom drops any declaration with `var()`), and the done line replacing the buttons. New `quietAroundTheIdleCard.guard.test.ts` (5, source-level as `funnelSaysWhyItIsQuiet`): in the empty-carousel branch of `LiveDashboard`, question, then idle card, then hidden list, with their wiring, and failing fixtures. `quiet/__tests__/route.test.ts`: the undo route's 500 carries `details` in development for the write error and a throw (QA B-6 edge case 1). `QuietHiddenList`: the reason is keyed on `state` (SA B-6 suggestion): "not relevant" only for `quiet_not_relevant`; a dated state with no date shows no reason line. Render test cases for that, for a catalogued story showing its static label over the title, for the heading hiding once the last row is shown again, and for Show again's outlined style |
| Tests run (2026-12-09) | `app/api/business-os/insights/`, `components/business-os/insight/__tests__/`, `hooks/useInsights.test.tsx`, `lib/business-os/insight/` (incl. `learn`, `visible`, the quiet guards), `supabase/migrations/__tests__/`, `dictionariesStayInStep`, `AdvisorQuietStateRepository`, `oneWriterPerStore`: **246 suites, 5,298 tests, all green**. `npm run lint:hooks`: clean. `npx jest --clearCache` after. No full suite, no tsc, no build |
| `console.*` | 0 in every touched file |
| Generic plans (was "For SA (open)") | **Resolved by SA Code Review: Finalize, ruling 1:** neither index may name `decision` in its predicate, and an index led by `decision` is rejected for the window read (an IN over three values would sort every page again). Applied as CR-F-1 (row above). A post-apply generic-plan `EXPLAIN` is optional info in ENV-B6, never a gate |

| SA Code Review: Finalize fixes (2026-12-09) | **CR-F-1:** 20261154 reshaped (row above): header (the generic-plan reason, pointing at the ruling), `$post$` (window `indpred IS NULL`; lookback predicate exactly `send_failed_at IS NULL`), the checker's two exact `pg_get_indexdef` strings and row 1 / 3 wording, the pre-check's decision CHECK moved to info (6 gates, 2 info), the text test, §5, §16, the insights module doc's "Admin reads" line. **CR-F-2:** ENV-B6 in §13. **Lows:** the `oneDashboardOneButton` describe renamed ("the secondary is the Needs-you outlined button, never a filled box"); the stale-comment note above corrected; the §5 test line split per migration. **Ruling 2 (owner: fix all; OB-13):** `InsightAdvisorCard` `handleDismiss` and `handleSnooze` show `toast.error(t('insights.action.failed'))` when `onAction` returns false, and a failed Not now no longer says "Hidden for a week."; new key `insights.action.failed` in en / he / es, word for word the approved `setup.clock.failed`. New `aFailedPressSaysSo.render.test.tsx` (5: failed Got it and Not now toast once, never the success line; saved presses show no error, Not now keeps its success; the key equals `setup.clock.failed` in all three languages). **Suggestions:** `QuietQuestion` moves focus back to its region after a saved answer (render test); the hover cue now works on all four outlined secondaries (the advisor card's secondary, the question's Not now, Show again, both Needs-you "open contact" buttons in `NeedsYouCard.tsx`): the border colour moved from inline `border` to `border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)]`, because an inline `border` always beat the hover class. `oneDashboardOneButton.guard` pins the class on all four files, that no hover-border class sits beside an inline border, with a failing fixture; the two Quiet render tests follow. `console.*`: 0 in `NeedsYouCard.tsx` and every other touched file. **Labels:** approved by the owner (OB-12) |

---

## Copy for owner approval (labels)

**APPROVED by the owner 2026-12-09 as written (en, he, es).**

Recorded in the requirement as OB-12. One short noun phrase per kind of advice, shown in the hidden list ("Hidden advice") as the row's name. Before this round these rows showed the owner's own card title or the type id. Spanish is in `es.ts` beside them, written with "tú". No em dash anywhere.

| id | he | en |
|---|---|---|
| `toil_manual_booking_entry` | הזמנות שהוזנו ידנית | Bookings Entered By Hand |
| `sys_automation_unadopted` | עבודה שאפשר להעביר לאוטומציה | Work An Automation Could Do |
| `conv_abandoned_bookings` | הזמנות שלא הושלמו | Abandoned Bookings |
| `ret_client_base_drift` | שינוי בהתנהגות הלקוחות | Change Across Your Clients |
| `agents_stopped` | סוכנים שהפסיקו לפעול | Stopped Agents |
| `cash_booking_unpaid` | הזמנות שלא שולמו | Unpaid Bookings |
| `cash_work_unbilled` | עבודה שלא חויבה | Unbilled Work |
| `biz_stopped_together` | תחומים בעסק שנעצרו יחד | Parts Of The Business Stopped Together |
| `cash_cancelled_unrefunded` | ביטולים ללא החזר | Unrefunded Cancellations |
| `conv_decline_reason` | סיבות לדחיית הצעות מחיר | Why Quotes Are Declined |
| `ret_cancel_pattern` | סיבות לביטולים | Why Bookings Are Cancelled |
| `cash_income_drop` | ירידה בהכנסות | Income Drop |
| `cash_client_concentration` | תלות בלקוח אחד | Reliance On One Client |
| `conv_quote_acceptance_drop` | ירידה באישור הצעות מחיר | Fewer Quotes Accepted |
| `web_mobile_conversion_gap` | פער המרה בנייד | Mobile Conversion Gap |
| `web_page_no_conversions` | עמודים בלי פניות | Pages With No Enquiries |
| `ret_package_ending` | חבילות שמסתיימות | Packages Ending |
| `ret_reschedule_churn` | תורים שנדחים שוב ושוב | Repeated Rescheduling |
| `cash_cards_expiring` | כרטיסי אשראי לפני תפוגה | Expiring Cards |
| `pricing_discount_abuse` | הנחות מופרזות | Excessive Discounts |
| `web_link_not_converting` | קישורים בלי המרות | Links Not Converting |
| `web_link_dead_destination` | קישורים שבורים | Broken Links |
| `conv_no_next_step` | אין צעד הבא | No Next Step |
| `cash_revenue_at_risk` | כסף שטרם התקבל | Money Not Yet Received |
| `conv_stage_dropoff` | נשירה בשלב במשפך | Stage Drop-off |
| `conv_service_rate_drop` | ירידה בהמרת שירות | Service Conversion Drop |
| `correlated_funnel_breakdown` | תקלה במשפך | Funnel Breakdown |
| `correlated_revenue_at_risk` | הכנסה בסיכון | Revenue at Risk |
| `correlated_retention_crisis` | משבר שימור | Retention Crisis |
| `correlated_pipeline_stall` | עיכוב במשפך מכירות | Pipeline Stall |
| `correlated_capacity_mismatch` | אי-התאמה בקיבולת | Capacity Mismatch |
| `correlated_service_health` | בריאות השירות | Service Health |
| `correlated_website_crisis` | אתר שלא ממיר | Website Not Converting |
| `correlated_cash_flow_warning` | אזהרת תזרים | Cash Flow Warning |
| `correlated_pricing_issue` | בעיית תמחור | Pricing Issue |
| `correlated_ops_inefficiency` | חוסר יעילות תפעולית | Operations Inefficiency |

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
| Hidden-list label missing for a type | Static key, then title, then W-Q7. Finalize round: every detector and story has a static key, and `quietType.test` fails for a new one until it gets a label in all three languages |
| The Health tile's two all-accounts reads of `client_send_decisions` scan the table (B-3, SA follow-up): `idx_client_send_decisions_claim` leads with `user_id`, so a read by `created_at` alone and a lookback without `user_id` are not served by it, and each 1,000-row page re-sorts | Fine at today's volume. When the tile's read timings (`doubleContactMessages`, `doubleContactLookback:*` in the "Health summary served" log) pass about 1 s, or the 7-day row count reaches a few thousand: partial index on `(created_at, id)` for the main read and on `(job_id, entity_id, created_at)` for the lookback, both `WHERE decision IN (...)`. A separate migration and env change with its own plan, not part of B-3. **Finalize round: written as 20261154 (§5, §15b): `(created_at, id)` not partial and `(job_id, entity_id, created_at) WHERE send_failed_at IS NULL`, no predicate on `decision` (SA finalize ruling 1, so a generic plan can still use them); not applied, ENV-B6** |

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

### SA Code Review: B-3

**Code Review by SA, 2026-12-08 (also the C-11 review of the new Health metric)**
**Status:** ✅ Code Approved, with one Low item (CR-B3-1) to fold in before QA, no SA re-pass

Read: the B-3 part of the uncommitted diff on `fix/learning-loop-phase-b-3`: `healthTypes.ts`, `rules.ts`, `evaluateHealth.ts`, the health-summary route, `ClientSendDecisionRepository.ts`, `types.ts` and every changed or new test. `MutateExecutor.ts` and `sendPortalDoor.ts` belong to another session and were not reviewed. Ran: all of `lib/admin/health/__tests__/`, `app/api/admin/health-summary/__tests__/`, `lib/business-os/learning-loop/__tests__/`, `learningLoopAdminReaders`, `adminReadMethods.guard`, `rangeCap.source.guard`, `rangeCapTrancheA.paging`, `admin-authz-surface.guard`, `enforcementPoints`: 19 suites, 809 tests, all green. Jest cache cleared. No tsc, build or full suite (per instruction).

**What is right.**
- **WR-5.** Pairing stays in `doubleContact.ts`, keyed on `(user_id, job_id, entity_id)`. The all-accounts lookback (`accountId` null) returns other businesses' rows for a shared entity id. Those rows form their own group. When that business has no message in the window, every pair in the group falls before the first bucket (`bucketIndexOf` is -1), so it counts nothing. The two route fixtures (main read and lookback) prove the key holds. Row ids are de-duplicated, so the lookback and the main read can overlap safely.
- **Coverage of the window.** The main read starts at `last7dStart` minus the largest `hours` interval (72 h today). The once-per-entity lookback reads strictly before that point. So there is no gap and no unbounded range scan: the lookback is chunked by entity id under one 20-page budget.
- **C-18 and isolation.** A ceiling on either read becomes `complete: false`: both metrics are inexact at 0 and the tile is in `LOWER_BOUND_TILES`, so it is amber, never green and never red. The figures say "Not counted", which is right, because the reader refuses a partial list and so has no minimum to show. Any other failure, or a deadline miss, gives `{ ok: false }`, which shows as unavailable. `readDoubleContact` never rejects. It starts beside the other reads and is awaited only at the end. A thrown builder is caught by `safe()`. No other tile reads its result. Route tests cover a main-read ceiling, a lookback ceiling, an unreadable main read and a failed lookback.
- **Counted since.** `countFrom` is the same edge as measure 5. The footnote names the date while it falls inside the 7 days, and the tile is "Not measured yet" while the date is at or after the window's end. The earlier half of a pair may be older than the date, as CR-B1-2 ruled.
- **Gate and response.** `requireAdmin` is still the first statement and is unchanged, and `admin-authz-surface` is green. The response carries four counts and a date. It holds no account id, entity id, row id, owner text or money, and a route test pins this. The repository logs carry counts only; the lookback logs `accountId: null` on this path. `console.*` is 0 in every touched file.
- **Service-role all-accounts read.** It is justified: OB-7 makes the tile platform-wide, and B2-R10 names it the one all-accounts read of the store. The read takes the narrowest set of columns that can pair rows and see a prevented double, and those columns are pinned. Its only caller, and the only file that passes the null form of the lookback, is the health route, and both are pinned in `adminReadMethods.guard`. `rangeCap` is green with no baseline change. Both readers page at 1,000 through `readAllPages`, ordered by time then `id`, with the abort signal attached.
- **The metric (C-11).** There are two count metrics with their own vocabulary (C-19) and one rule, `atLeast doubleContact7d 1` → red, matching OB-7's "should be zero". The 24 h figure is shown but has no rule, which is right: one 7-day rule avoids two reds for the same event. The tile is green only on an exact, complete read. Its labels and description contain no "OK" and no em dash.

#### Code Review Comments
1. `app/api/admin/health-summary/route.ts` `readDoubleContact`, and `doubleContactMeasurement`: **CR-B3-1: before counted-since, do not read.** When `countedSince` is at or after `windows.end`, the tile cannot count anything. Today it still runs both all-accounts reads. If one of them hits its ceiling, the tile shows amber "Too many messages to check them all" when it should show "Not measured yet", because the inexact branch wins over `not_measured` in `colourTile`. **Change:** in `readDoubleContact`, when `countedSince` is set and its 00:00 UTC is at or after `windows.end`, return `{ ok: true, value: { complete: true, zeros…, countedSince } }` without reading. The evaluator already turns that into "Not measured yet". **Test:** with the date in the future, the route makes no `client_send_decisions` call and the tile is `not_measured`. This also keeps the page from paying for the tile until 2026-12-09. — Priority: **Low**

#### Rulings on the Dev's points
1. **The tile's own amber wording: approved.** The shared lower-bound headline is about AI calls ("not all calls counted"), and here it would name the wrong thing. The per-tile map `LOWER_BOUND_HEADLINES` leaves the spend tile's words byte-identical. "Too many messages to check them all; not proven clear" and the `OTHERWISE_DOUBLE_CONTACT` line say what happened and what green needs. No em dash, no "OK". "Not counted: too many messages" with `exact: false` is better than a lower bound, because no lower bound exists.
2. **"Not measured yet" until counted-since (2026-12-09): approved.** No double contact can be counted before the gate recorded every job. So a green from an empty window would be a claim with no data behind it, the same reason measure 5 shows `not_measured`. A green while the date is inside the 7 days is acceptable, because the footnote names the date. Apply CR-B3-1 so a ceiling cannot turn this period amber.
3. **Excluding the new tile from the M-5 hash pin rather than re-recording: approved.** Pin D proves that M-5 changed words only in the tiles it covered. Re-recording the hashes in the same commit as a new tile would make any change to those tiles' shapes in this diff invisible. Excluding the tile by name keeps the old hashes as proof. The exactness test stops the list from hiding anything else. The new tile's rule is covered elsewhere: by `rules.config.test` (priorities and vocabulary) and by `doubleContactTile.test`.
4. **Worst case about 10 s added by the lookback: acceptable as built. No total budget is needed now.** The lookbacks already run in parallel across jobs. Only the main read and the lookback are sequential, and they must be, because the lookback needs the entity ids the main read returns. The tile runs beside the other reads, so it adds latency only beyond the slowest of them, and a lookback past its deadline makes only this tile unavailable. 10 s is inside the function's default duration. Watch the `doubleContactMessages` and `doubleContactLookback:*` timings already logged in `reads`. If the tile is regularly the slowest read on the page, give it one total budget (the lookback gets what the main read left over) rather than adding more parallelism.

#### Optimisation Suggestions
- **Index (follow-up, not B-3).** Neither all-accounts read is served by an index. `idx_client_send_decisions_claim` leads with `user_id`, so a read by `created_at` alone and a lookback without `user_id` both scan the table, and every 1,000-row page re-sorts the result. The table is a day old and small, so this is fine today. Record it in §16: when the tile's read timings pass about 1 s, or the 7-day row count reaches a few thousand, add a partial index on `(created_at, id)` for the main read and `(job_id, entity_id, created_at)` for the lookback, both `WHERE decision IN (...)`. That is a migration and an env change, so it needs its own plan.
- `listAdminEarlierMessagesForEntities(accountId: string | null, …)`: the guard catches a literal `null` only. A nullable variable such as `x ?? null` would silently drop the account filter on a future caller. Consider an explicit sentinel (`ALL_ACCOUNTS`) or a separate method name if a third caller ever appears. Not blocking: the two callers today are pinned, and the per-business route passes a Zod-checked uuid.
- The lookback's cross-account rows for a shared entity id use up its 20-page budget. On a platform with many `email:` keys this could turn the tile amber early. That fails in the safe direction (amber, not wrong), so no change is needed.

#### Code Approved for QA: Yes
CR-B3-1 is Low. The Dev folds it in with its test before QA, and SA checks it against the diff at handover with no further pass. QA's acceptance follows §9: red on a fixture with two automatic messages inside the interval, green on a clean fixture, and the 6.5 double-contact lines. On a live check before 2026-12-09 00:00 UTC, expect "Not measured yet".

### SA Code Review: B-4

**Code Review by SA, 2026-12-08**
**Status:** ✅ Code Approved for QA with conditions: CR-B4-1 (Medium, plan and header text only, no code) and CR-B4-2, CR-B4-3 (Low). No SA re-pass: SA checks all three against the diff at handover. **ENV-B1 must not start until CR-B4-1's step 0 has passed.**

Read: the B-4 part of the uncommitted diff on `fix/learning-loop-phase-b-3`: 20261152 with its pre-check, checker and rollback; the generated 20261153 with its rollback, pre-check and checker; the generator diff; `AdvisorQuietStateRepository.ts`, `types.ts`, `index.ts`; `learn/attention.ts` and `learn/types.ts`; `featureFlags.ts`, `.env.example`, the environment catalogue; the descriptor, `businessOwnedTables`, the 20260916 edit, `classification-baseline.json`, `.gitattributes`; every new or changed B-4 test and guard. `MutateExecutor.ts`, `sendPortalDoor.ts` (another session) and the B-3 health files (already reviewed) were not reviewed. Ran: 43 suites, 1,678 tests (B-4 tests, `learn/__tests__/`, purge, export classification, `businessOwnedTables`, the migration text test, `migrationNumberUnique`, credit-lots, `security-definer-surface`, `inventory-security-definer-functions`, `testAccountCleanupSql`, `testAccountCleanupInboundFk`, `oneWriterPerStore`, `rangeCap.source`, `mutationOrSelect`, `featureFlags`, environment catalogue, test-account-cleanup): all green. `npm run test:bos-entitlements` (task 4.8): 384 suites, 10,793 tests, all green. Jest cache cleared. No tsc, build or full suite (per instruction). No migration applied and no SQL run. No B-4 file imports the entitlements module. `console.*` is 0 in every touched file.

**What is right.**
- **20261152 (`supabase-ops`).** One transaction. An order guard runs first. The CREATE is guarded and the business FK sits in its own guarded DO block (NOT VALID, the 20261145 pairing). A post-condition aborts on a wrong shape. RLS is on with one owner `SELECT` policy `TO authenticated`. `anon` is revoked, `authenticated` write privileges are revoked, and `service_role` has all. No function and no trigger, so nothing joins the definer surface (`security-definer-surface` green). Paste-safe: no `into`, LF pinned. Pre-check: 7 non-raising rows. Checker: 16 gates, and every gate needs the table, so all 16 read FAIL before the paste. Row 16 leaves out the cleanup function by name, so the checker stays valid after ENV-B2. Rollback drops the policy and the table and carries the WR-8 wording verbatim, plus the right order (flag off, 20261153 rollback first, code or flag). Timing case 1 is right: the deployed code never names the table.
- **20261153 (generated).** Chained on 20261148. The body is the 20261148 body plus the step A row and the two G-18 review rows (pinned by the 20261153 block). The stamp moves to `49ea0b3534cde1b2`. The pre-check proves 20261148 is live and 20261153 absent, the table and both links, and that nothing points at the table. In the checker, rows 5 to 9 and 11 read FAIL before the paste, and row 11 is the md5 operator gate. Its header names both fail-closed windows. Timing case 2 is right: right after the B-4 deploy is Ready.
- **WR-1.** `startSpell` inserts first. It takes the update path only on `23505`, as two conditional updates: `.eq('state','shown')`, then `.in(dated).lt('hidden_until', now)`. Each uses `{ count: 'exact' }`, with no `.or()` and no `.select()`, and `started = count === 1`. A row that is quiet now is never touched, and two racing presses start at most one spell. The test pins the call shape on every path. `answer` and `showAgain` use the same shape. There is no delete, upsert or `.or(` in the source.
- **WR-2.** `runEndsAt[type]` is the `created_at` of the newest counted reaction, passed through as read, with microseconds kept. The exclusion is `at <= runFrom`. `Date.parse` truncates both sides to milliseconds the same way, so the triggering press is always excluded. The only cost is that a reaction in the same millisecond is also excluded, which is conservative. The test proves a triggering row later than the app's `now` does not count after the spell. An unparsable `runEndsAt` is refused before any statement.
- **WR-3.** `AttentionReaders.quietState` has no default, and `quiet` is absent (not null) without it. `buildLearned` is unchanged, and the guard pins its `learnAttention(supabase, userId, now)` call. `learnQuiet` requires the reader. Today, only the repository, `attention.ts`, `learn/types.ts`, the descriptor notes and the barrel name the repository or `learnQuiet`.
- **The quiet part.** It decides in one place for both callers. Runs count advisor rows only (OB-1). Exposures neither count nor break a run. An approval resets it. With no row the whole window counts (OB-9). Each read fails on its own (condition 3): an unreadable quiet state gives `active: null`, fails open and logs one `error` line, while `byType` / `byDetector` are unchanged. An unreadable history gives `partial` with `active` kept.
- **Tenant isolation.** Every statement is `.eq('user_id', userId)` on the service role, and the reason is in the header and the constructor. A cross-tenant `showAgain` matches nothing (`found: false`). The table's `insight_id` FK checks only that the insight exists, not who owns it. That is safe because B-5 takes the insight from `findById(insightId, user.id)`, and B-6 must keep the fallback title read user-scoped (`findTitlesByIds(userId, ids)`, §12), so a wrong id can never leak another tenant's title.
- **Registrations.** Descriptor: `reset`, `insights`, LEAF, `rows`, export excluded as activity. Also `businessOwnedTables`, the baseline 171 = 39 + 0 + 132, `oneWriterPerStore` with a failing fixture, and the flag reader with its test (`parseBooleanFlag`, default off, server-only, not `use…`). The `.gitattributes` additions are appended, and line 2 is unchanged.

#### Code Review Comments
1. §5, §13 ENV-B1 / ENV-B2, and the 20261152 header Timing paragraph: **CR-B4-1: apply 20261152 in the same sitting as merge, deploy Ready and 20261153, and first prove 20261148 is live.** From the 20261152 paste until the 20261153 paste, every path that calls the cleanup function refuses on G-10 / G-18 (the 20261153 checker header says so). That covers the Danger Zone check and delete, admin delete and anonymise, and **self-service account deletion**. The plan says only "before merge, after SA code review and the user's diff approval". The owner is shipping Phase B together and B-5 / B-6 are not written yet, so "before merge" could become days of fail-closed account deletion. **Change (text only):** (a) ENV-B1 and the 20261152 header say: apply only when the merge is next, then merge, wait for Ready, apply 20261153 and run its checker, all in one sitting. They also name the window and what refuses inside it. (b) Add **step 0** to ENV-B1 (read-only): run the 20261153 pre-check now, before the 20261152 paste, and expect FAIL on rows 2 to 5, because the table does not exist yet. Row 1 must say `ok`, which proves the 20261148 stamp is live. No record of ENV-5 or ENV-7 exists in the Phase A workplan (tasks 5.16 and 6.10 are unchecked), and this session had no read-only catalog tool, so SA could not confirm it. If row 1 fails, stop: ENV-5 / ENV-7 are owed first. Otherwise 20261152 would open a fail-closed window that 20261153 cannot close, because its pre-check refuses. — Priority: **Medium**
2. `supabase/migrations/20261152_advisor_quiet_state.sql` policy: **CR-B4-2: write the policy as `USING ((select auth.uid()) = user_id)`.** ENV-B1's probe includes "Supabase advisors clean for the table". With a bare `auth.uid()`, the performance advisor reports `auth_rls_initplan` on this table, so the probe would fail on a correct apply. This is the precedent 20261145 too, which is why the plan missed it. The wrapped form is evaluated once per statement. Checker row 13 (`LIKE '%auth.uid()%'`) still matches the stored `( SELECT auth.uid() AS uid)`. Update the migration text test if it pins the bare form. The alternative is to narrow ENV-B1's probe to the security advisor and state why, but the code fix is one line and better. — Priority: **Low**
3. `lib/business-os/insight/learn/__tests__/quietIsDisplayOnly.guard.test.ts`: **CR-B4-3: cover chat directly.** The header and WR-3 say chat never reads quiet state. Today that holds only through `buildLearned`. A chat file that imports `learnQuiet` itself would pass this guard, and rule 7 too, since it would not call `.listForUser(`. Add `lib/business-os/chat`, `lib/business-os/bizql` and `app/api/business-os/chat*` (the four route folders) to `NEVER_QUIET_DIRS`. B1-R5 says a quiet type is still answered when asked. — Priority: **Low**

#### Rulings on the Dev's points
1. **Two hidden-until CHECKs, the partial `insight_id` index, and the FK-name post-condition: all approved.** Two named CHECKs say the same as one shape CHECK, and the checker can name each. The partial index is the optional index from the workplan review: cheap, and it serves the SET NULL on an insight delete. The post-condition matters because the cleanup review names `advisor_quiet_state_insight_id_fkey` literally. A differently named link would fail G-18 closed after 20261153, so refusing at apply time is right.
2. **`learnQuiet(supabase, userId, now, options, readers)` with `readers.quietState` required: approved.** It is the WR-3 reading of W-Q4: the reader is passed explicitly and never built. B-5 passes `new AdvisorQuietStateRepository(supabaseServer)` (or the singleton) from the GET and the press. A unit test can then inject a fake without mocking the module.
3. **`quietIsDisplayOnly.guard` created in B-4: approved.** WR-3 is a B-4 rule, so its guard belongs in B-4. B-5 extends it with the filter rules. Apply CR-B4-3.
4. **Flag also in `.env.example` and the environment catalogue: approved.** It follows the `INSIGHT_HYPOTHESES_ENABLED` precedent, and `catalogueDrift` expects every reader there. The catalogue copy has no em dash and says "the same for every business" (OB-4).
5. **20261148 moved to `PENDING_PREVIOUS` beside 20261146: approved.** Neither apply is recorded, so filing them as `APPLIED` would be a claim without evidence. The bytes are pinned either way, and the per-environment proof is the 20261153 pre-check row 1, never a comment. Move both pairs to `APPLIED` when ENV-5 and ENV-7 are recorded. CR-B4-1(b) makes that proof the first step of ENV-B1.
6. **The answer-response gap for B-5: neither option. Amend §2.2 so the answer responds `{ success: true, data: { state } }`, with no `hiddenUntil`.** Both done lines are fixed copy ("hidden for 30 days", "won't be shown again"), so the card needs no date. The state follows from the answer, so no second read is needed. The date reaches the client only through the next GET's `quiet.types` (`learnQuiet({ runs: false })`), which is where the hidden list reads it in B-6. Option (a) adds a read whose failure would need its own handling just to return an unused field. Option (b) adds a second row reader beside `listForUser`, against rule 7's intent. `answer` stays `answered: boolean`.
7. **Rule 7 heuristic (`.listForUser(` plus a quiet-repository, table or `quietState` name in the same file): approved.** Together with `oneWriterPerStore`, which fails any `.from('advisor_quiet_state')` outside the repository, read or write, it covers both a second reader through the repository and a raw read. Known limits, both acceptable: (a) a false positive for a file that passes `quietState:` to `learnQuiet` and also calls another repository's `.listForUser(`. It fails loudly, which is the safe direction. If B-5's GET or press hits it, rename the local, never weaken the rule. (b) A reader injected under a type alias that names none of those strings would slip past. The `Pick<AdvisorQuietStateRepository, 'listForUser'>` type makes that unlikely.

#### Rulings on the questions put to SA
- **Editing the applied `20260916_business_data_ownership.sql`: acceptable, text only, never re-applied.** It is the established registry pattern: five earlier commits added names here, including `client_send_decisions` (20261145), and `businessOwnedTables.test` checks parity with it. The loop skips a table that is absent and a constraint that exists, so re-running it would be a no-op on every database. The inbound-FK guard's hand copy and sha re-pin follow it. One note on its comment (suggestion below): on a fresh install in file order, 20260916 runs before 20261152 and skips the table. The FK there comes from 20261152's own DO block, not from this array.
- **Cleanup chain: 20261153 on 20261148 is correct.** Whether 20261146 and 20261148 are live in production is **not verified**: there is no apply record, and this session had no read-only catalog tool. Hence CR-B4-1(b).

#### Optimisation Suggestions
- `20260916` comment (both the new line and the `client_send_decisions` precedent): "naming it here is what makes a FRESH install correct" overstates it, because the loop skips an absent table. Something like "kept in step with `BUSINESS_OWNED_TABLES` (parity test); the constraint itself comes from 20261152" is accurate. Optional, text only.
- `oneWriterPerStore.guard` scans `lib`, `app` and `components` but not `hooks/`. The table has an `authenticated` SELECT policy, so a hook could read it through the browser client unseen. Consider adding `hooks` to the roots (pre-existing scope, so not blocking).
- `showAgain` also matches a row already `shown`. A double press from a stale tab returns `found: true` and moves `run_from` to now, which resets a run in progress, and B-6 would audit a second "undone". It is harmless. B-6 may prefer `.neq('state', 'shown')` and treat a shown row as already done (200, no audit) rather than 404.
- 20261152 post-condition: the message for the `anon` SELECT branch says "can still write". "can still read or write" would be accurate.

#### Code Approved for QA: Yes, with CR-B4-1 to CR-B4-3 folded in first
QA follows §10: the checker fails before the apply and all rows are `ok` after; with the flag absent, the dashboard response is byte-identical; `learned.attention.quiet` is absent from the detect cron's state. ENV-B1 runs only as CR-B4-1 describes, in one sitting with the merge, the deploy and ENV-B2, after step 0 shows the 20261148 stamp live.

### SA Code Review: B-5

**Code Review by SA — 2026-12-09**
**Status:** ✅ Code Approved (one Low text fix, CR-B5-1, to fold in before QA; one copy question for the owner, CR-B5-2, before ship)

Reviewed the uncommitted B-5 diff on `fix/learning-loop-phase-b-3`: `app/api/business-os/insights/route.ts`, `AutonomousWorkFeed.ts`, `hooks/useInsights.ts`, `InsightAdvisorCard.tsx`, `LiveDashboard.tsx`, new `visible/quietFilter.ts` and `QuietQuestion.tsx`, the seven keys in en / he / es, `lib/audit/{events,eventAudience,filterOptions}.ts`, the new tests and guards, and the edited `quietIsDisplayOnly.guard`. Read against §2.2 (as amended by the B-4 ruling), §2.5, §11, WR-2, WR-3, WR-4, WR-13, W-Q8, W-Q9, and requirement B1-R1 to B1-R13, OB-1 to OB-3, OB-6, OB-8 (5.3), OB-9, S-7. `MutateExecutor.ts` and `sendPortalDoor.ts` not reviewed (another session).

**Run by SA:** `app/api/business-os/insights/__tests__` (all six), `lib/business-os/insight/visible`, `lib/business-os/insight/reporting`, `quietIsPlatformWide`, `quietNeverTouchesNeedsYou`, `quietIsDisplayOnly`, `oneReaderOfHistory`, `quietPart`, `briefingReadsNoAdvisorCards`, `QuietQuestion.render`, all of `lib/audit/__tests__`: 32 suites, 393 tests, green. `oneWriterPerStore` (6) and `dictionariesStayInStep` (9): green. `npm run lint:hooks`: clean. `npx jest --clearCache` after. No full suite, tsc or build.

What was checked and holds:

- **Flag off.** GET: no quiet read; `findActive` gets exactly `params.limit`; `withoutQuiet` with an empty set returns the same array (insights and stories); My Day is called with one argument. POST `dismiss` / `snooze`: `quietSpellAfterPress` returns before any read or write, so the response is the old one. `quiet_answer` answers 409 `quieting_off` after the ownership read, with no write (it was a 400 before, which no client sent). The one visible addition is `quiet: { enabled: false, types: [] }` in the GET body, plus `quietTypeCount: 0` in the log line. **That field is acceptable with the flag off:** §11 specifies it ("`enabled: false` and `types: []` when off"), the B-5 test line reads "response unchanged apart from `quiet.enabled: false`", nothing renders from it in B-5, and the hook falls back to the same value when it is missing. What the owner sees is unchanged, which is what B1-R12 and the 5.4 line require. The B-4 QA observation (byte-identical check moves to B-5) is met by `quietGet` "the calls are exactly as before" and "the response keys are the ones it always had, plus quiet".
- **Tenant isolation.** The order is auth → Zod → `findById(insightId, user.id)` (404) → switch. The press helper and the answer take the type and the insight id only from that row; a `recommendationType` in the body is not in the schema, so it is stripped. `startSpell`, `answer` and `listForUser` are all `user_id`-scoped (B-4). Cross-tenant answer: 404, no write (tested).
- **Third press.** It runs after the press's own write, and `logHistory` is awaited inside `updateStatus`, so the press is in the history `learnQuiet` reads. Unreadable state or history fails open. An effective type is never re-spelled. `run >= 3` (OB-9: an older run that is already above 3 starts on the first press after switch-on, as the owner confirmed). `run_from = runEndsAt[type]`, the newest counted row's database `created_at` (WR-2). A lost race gives `started: false` (no question, no audit). The WR-13 comment is present and `updateStatus` is unchanged. This matches `learnQuiet` exactly: advisor rows only (`gap_id` excludes Needs-you and held), exposures skipped, `approved` breaks the run, rows at or before `run_from` excluded.
- **Answer.** The order is as §2.2 amended: 401 → 400 (superRefine: required for `quiet_answer` only, two values only) → 404 → 409 `quieting_off` → write → 500 on error (details only in development, logged with `{ err }`, nothing audited) → 409 `no_open_question` → audit → `{ success: true, data: { state } }`, with no `hiddenUntil`. The error format, Pino child logger and `correlationId` match the rest of the route.
- **Display only.** The detect run, `buildLearned`, `DetectorEngine` and the briefing import none of `quietFilter`, `learnQuiet` or `AdvisorQuietStateRepository` (guards, each with a failing fixture). The carousel filter runs straight after `findActive`, before projections, outcomes and `markManySurfaced`, so a hidden card is not marked surfaced. My Day filters in memory on the raw `detector_id`, after `handled_by` and before mapping. Its query chain is unchanged (WR-4, pinned by a recording-client test). `quietFilter.ts` is pure and follows SB-5's four rules.
- **OB-1.** Needs-you files and the held-send routes import nothing from the quiet paths (guard). Three Needs-you Not now and three held Don't send give no run (unit). The answer and press paths exist only on advisor cards.
- **Copy.** The seven keys match 5.3 character for character in en, he and es. No em dash in the keys or the new component. The Hebrew is passive or infinitive throughout (נדחתה, יוסתרו, לא יוצגו, אפשר להחזיר, כדאי לנסות), so it is gender-neutral.
- **Audit.** Both events are `bos`, `info`, written non-blocking (`Promise.resolve().then(...).catch(log)`), with details `{ recommendationType, insightId }` and `answer`: no title, client name or amount. Counts 259 / 92 pinned.
- **`console.*`:** none in any touched file. **Entitlements:** no import from `lib/business-os/entitlements/`.

#### Code Review Comments
1. `lib/audit/events.ts` (the B-5 comment above `BOS_ADVISOR_QUIET_STARTED`): **CR-B5-1.** The comment says "Entity: insight", but the route writes `entityType: 'settings'` (ruling 4 below). Change the comment to "Entity: settings (the owner's own display choice; no `insight` entity type exists), id = ...". Text only. — Priority: Low
2. Requirement 5.3 `insights.quiet.error`, as shown by `QuietQuestion` on a failed **answer**: **CR-B5-2 (for the owner, not the Dev).** The approved line says "That didn't save. Nothing was hidden. Please try again." On the answer path, that is not true. By the time the question shows, the press has already stored the spell as `quiet_unanswered` for 30 days (B1-R6, OB-6), so the type **is** hidden, as Not now. The code behaves correctly: it hides nothing beyond what the press started, and the component header says so. Only the sentence is wrong. It stays true for B-6's undo, where a failed Show again does leave things as they were. The Dev must not change approved copy. TL to put it to the owner before ship. Options: (a) keep it as approved; (b) a separate answer-path key, for example "That didn't save. For now this kind of advice is hidden for 30 days. Please try again." in all three languages, keeping `insights.quiet.error` for B-6's undo. Does not block QA. — Priority: Medium (owner decision)

#### Rulings on the Dev's points
1. **A failed press write still answers 200: approved.** The press's behaviour must not change while the flag is off, and the press response is the owner's existing UX. With the flag on, the failed write is now logged and skips the spell, which is the conservative direction. Returning a 500 on a failed Dismiss / Not now write is a real, pre-existing gap (the card leaves the carousel and the next load brings it back). Record it as a separate follow-up, outside Phase B.
2. **`QuietQuestion.tsx` as its own component: approved.** It keeps a 4,000-line card from growing, it can be tested on its own (the render test), and it is the same pattern as the other sub-components in that folder. Not a new pattern.
3. **`LiveDashboard` renders the question above `AdvisorIdleCard` when the press emptied the carousel: approved.** Without it, the third press on the last card would start a spell and the question would never show. That breaks "the card asks" (B1-R6) for exactly the owner most likely to reach it, one with few cards. It can only render when `quietPrompt` is set, and only a server `askQuiet` sets that, which needs the flag on. So flag-off rendering is unchanged. The plan's "no logic change" was about the props. This is the minimum logic needed to keep B1-R6 true.
4. **Audit entity `settings`: approved.** Adding an `insight` entity type would need `AUDIT_ENTITY_TYPES`, a classification in `ownerVisibility.ts`, and a matching change to the owner RLS policy (`ALTER POLICY` migration plus `ownerPolicyMigration` parity). That is a migration for a label. `settings` is already owner-visible, which is right: the owner can read her own choice back. The details are her own ids and a detector id. Fix the comment (CR-B5-1).
5. **`BOS_ADVISOR_` filter group: approved.** It follows the `BOS_HELD_SEND_` / `BOS_LEAD_ALERT_` precedent, and without it the admin filter shows a "Bos" group. `filterOptions.test` is green.
6. **`quietIsDisplayOnly.guard` in `learn/__tests__/`: approved.** B-4 created it there (ruling 3 of the B-4 review), and moving it would only churn. §11's file list is superseded on this point.
7. **No refetch after an answer: approved.** An answer cannot change what is shown. Both `quiet_not_now` (keeps `hidden_until`) and `quiet_not_relevant` (`hidden_until` NULL) stay effective, exactly as `quiet_unanswered` was. The press already refetched, and the GET then left the type out. The only thing that changes is the date and state in `quiet.types`, which nothing in B-5 renders and B-6 reads on its next load.
8. **Over-fetch not trimmed back to `limit`: approved (W-Q8 best effort).** Every card returned is shown, and every one is marked surfaced, so exposure stays honest. The response can carry up to `quietTypes.size` more than `limit` (never more than 50) when no quiet card was in the top rows. The carousel takes any length, and the change appears only with the flag on. Trimming is an optional suggestion below, not a requirement.

#### Optimisation Suggestions
- **GET with `?status=` and the flag on** still reads the quiet state, although it filters nothing on that path. The read is small, and B-6 may want `quiet.types` on every response, so leave it unless B-6 shows otherwise.
- **Trim to `params.limit` after `withoutQuiet`** (`.slice(0, params.limit)`) if the caller's limit should stay a ceiling. It costs one line and keeps the response no larger than asked. Optional.
- **`useInsights.answerQuiet`'s `catch`** returns false silently. The owner sees the error line, and the server logs any failure it receives, but a network failure leaves no trace anywhere. The hook has no logger today, so this is consistent with the rest of it. Not blocking.
- **Follow-up outside Phase B:** answer 500 on a failed Dismiss / Not now write (ruling 1).

#### Code Approved for QA: Yes, with CR-B5-1 folded in first
QA covers the §11 acceptance lines on fixtures and unit tests, or on one preview through ENV-B5 only (WR-7; designated test account only, never the chat eval account). This includes the B-4 carry-over: with the flag absent, the dashboard response is unchanged apart from `quiet: { enabled: false, types: [] }`. Manual check of the critical path: the third Dismiss shows the question once, with two answers; both done lines; close sends nothing; the last card's press shows the question above the idle card; Hebrew renders right to left. CR-B5-2 goes to the owner through TL before ship, not before QA.

### SA Code Review: B-6

**Code Review by SA — 2026-12-09**
**Status:** ✅ Code Approved for QA (one copy question for the owner, CR-B6-1, before ship; one Low hardening, CR-B6-2, to fold in before ship)

Reviewed the uncommitted B-6 diff on `fix/learning-loop-phase-b-3`: new `app/api/business-os/insights/quiet/route.ts` and its test, `lib/business-os/insight/visible/quietType.ts` and its test, `components/business-os/insight/QuietHiddenList.tsx` and its render test, `quietHiddenListTitles.test.ts`, `findTitlesByIds.test.ts`; `InsightRepository.findTitlesByIds`; `AdvisorQuietStateRepository.showAgain` (B-4 file); `BOS_ADVISOR_QUIET_UNDONE`; the eight keys in en / he / es; and the B-5 files touched for B-6 (`insights/route.ts` GET `withFallbackTitles`, `hooks/useInsights.ts`, `InsightAdvisorCard.tsx`, `LiveDashboard.tsx`, `quietIsPlatformWide.guard`). Read against §12, the B-6 notes in §15a, §13 (ENV-B4 and the flag plan), WR-9, WR-12, W-Q3, W-Q7, W-Q10, and requirement B1-R9 to B1-R11, OB-1 to OB-10 and 5.3. `MutateExecutor.ts` and `sendPortalDoor.ts` not reviewed (another session).

**Run by SA:** `app/api/business-os/insights` (all suites incl. the new `quiet/route.test`, `quietHiddenListTitles`, `quietGet`, `quietPress`), `lib/business-os/insight/visible`, `findTitlesByIds`, `AdvisorQuietStateRepository.test`, `quietIsPlatformWide`, `QuietHiddenList.render`, `QuietQuestion.render`, all of `lib/audit/__tests__` and `lib/business-os/insight/learn/__tests__`: 39 suites, 528 tests, green. `lib/business-os/insight/__tests__` and the translations: 13 suites, 470 tests, green. `dictionariesStayInStep`, `oneWriterPerStore`, `noPerInsightDelete`, `quietNeverTouchesNeedsYou`: 35 tests, green. `npm run lint:hooks`: clean. `npx jest --clearCache` after. **Disclosure:** a shell expansion that came back empty made one `npx jest` call run the whole suite by mistake. It reported 121 failures, all in `lib/agentkit/v6`, `lib/agentkit/v4`, `lib/pilot`, `lib/orchestration` and one `lib/cron` QA recorder. This branch touches none of those files, so they are not attributed to B-6. Nobody checked whether they also fail on `main`. No tsc, no build, no DB access.

What was checked and holds:

- **Undo route, order and format.** auth (401) → body that is not JSON → `undefined` → Zod (400: `min(1).max(200).regex(QUIET_TYPE_PATTERN)`) → `showAgain(user.id, type, now)` → write error 500 (`{ err }`, `details` only in development) → `found: false` 404 `not_found` → audit when `changed` → `{ success: true, data: { changed } }`. The Pino child carries `correlationId`. The catch-all is a 500 with the development guard. This matches `new-api-route` and the insights route's own shape.
- **Tenant isolation (`tenant-isolation-guard`).** The only id the route acts on is the session's; nothing in the body names a user or an insight. Both statements in `showAgain` (the update and the head-only count) are `.eq('user_id', userId)`. Another owner's type gives `count = 0`, then a head count of 0 for her, so 404 with no write. The test proves her row is byte-identical. The service role is documented at the call site and in the repository header (the table grants no write to `authenticated`). `findTitlesByIds` is `.select('id, title').eq('user_id').in('id', unique).limit(n)`. The state row's `insight_id` FK proves existence, not ownership, and the comment says so. Another business's id returns nothing (tested). The title is shown only to the owner whose card it was.
- **Already shown is a no-op.** The update is limited to the three quiet states, so a shown row matches nothing, `run_from` is untouched, and `changed: false` skips the audit (tested: 200, no second audit). Two presses racing are safe because the update is atomic and only one can match. WR-1's shape is kept (`{ count: 'exact' }`, no `.or()`, no `.select()`).
- **W-Q10.** The route imports and calls nothing from `featureFlags`. `quietIsPlatformWide` now pins this with a rule. The test proves it works with the flag absent and with `false`.
- **Flag off.** The GET reads no quiet state and no titles (`withFallbackTitles` returns `[]` at once on an empty `active`), so the GET is exactly as B-5 left it (`quiet: { enabled: false, types: [] }`, tested in `quietHiddenListTitles` "flag off"). `QuietHiddenList` returns `null` for `types: []` with `undone` false, in the card and under the idle card. So with the flag off nothing renders.
- **Label order.** `quietTypeLabel`: static `insight.detector.<id>` (present = "did not echo the key"), then `fallbackTitle` (trimmed), then `readableTypeId`. The GET's `warn` uses `hasStaticDetectorLabel` on `en`, and the test proves en, he and es share that key set. One warn is logged per type that has neither. This is W-Q7 as ruled.
- **WR-9.** `quietType.test` walks every detector `DetectorEngine` constructs and every `correlated_<patternId>`, and has a fixture that proves the check can fail. The route imports the same constant, so the test and the route cannot drift. See CR-B6-2 for the one gap the walk cannot cover.
- **Copy.** All eight keys match 5.3 exactly in en, he and es (checked against the requirement table). There is no em dash. The Hebrew is passive or infinitive. `footer_one` / `footer_other` follow the files' plural convention, and the component picks `_one` at exactly 1.
- **Accessibility.** "Show list" has `aria-expanded` and `aria-controls`. The list is a labelled region that takes focus when opened and after a success. Each Show again has `aria-describedby` pointing at its label. The done line is `role="status"` and the error is `role="alert"`. The date uses `timeZoneOptions`, so the business clock decides the day (tested across midnight in Asia/Jerusalem).
- **Audit.** `BOS_ADVISOR_QUIET_UNDONE` is `bos` / `info`, non-blocking (`Promise.resolve().then(log).catch`), with details `{ recommendationType }` only. Counts 260 / 93 are pinned. `entityId: null` has precedent (`friend-invites`, `entitlements/launch`).
- **`console.*`:** none in any touched file. **Entitlements:** no import from `lib/business-os/entitlements/`. **Client bundle:** `quietType.ts` imports `en`, but `LanguageContext` already bundles all three dictionaries, so the client pays nothing extra.

#### Code Review Comments
1. Requirement 5.3 `insights.quiet.error`, as `QuietHiddenList` shows it on a failed **Show again**: **CR-B6-1 (owner decision, not a Dev change).** "That didn't save. Nothing was hidden. Please try again." It is literally true that the failed press hid nothing. But on this path the owner's question is "is it still hidden?", and "Nothing was hidden" reads as "nothing is hidden". The truth is the opposite: the type stays hidden, and the row right above the error still says "Hidden until {date}" or "Hidden: not relevant". The line is not false, but it misleads at exactly the moment it matters. This corrects the SA B-5 review, which said the line "stays true for B-6's undo" without that qualification, and that statement went into OB-10. The code is right and uses the approved key, so the Dev must not change the copy. Since OB-10, `insights.quiet.error` is used **only** by Show again (`QuietQuestion` uses `answerError`), so the owner can reword the existing key with no new key. Options: (a) keep it as approved; (b) reword `insights.quiet.error` to, for example, en "That didn't save. This kind of advice is still hidden. Please try again." / he "השמירה לא הצליחה. המלצות מהסוג הזה עדיין מוסתרות. כדאי לנסות שוב." / es "No se pudo guardar. Este tipo de consejo sigue oculto. Inténtalo de nuevo." If (b), also update the two code comments that call the old line "true here" (`QuietHiddenList.tsx` header, `QuietQuestion.tsx` header) and the 5.3 row, and record it as an OB. Does not block QA. — Priority: Medium (owner)
2. `app/api/business-os/insights/route.ts` `quietSpellAfterPress` (B-5 code): **CR-B6-2.** WR-9's walk proves today's catalog matches `QUIET_TYPE_PATTERN`. The press, though, takes the type from the stored `insights.detector_id`, and that also has other writers (`InsightRepository` around line 2491 `input.detectorId`, `InsightActionEnqueuer`, `AutomationManager`) and older rows from retired detectors. A stored id outside the pattern (a hyphen or a capital, say) could be quieted by a third press and then never brought back: Show again would answer 400. Fix it where the spell starts, with one line: return `false` (no spell, no question) when `!QUIET_TYPE_PATTERN.test(type) || type.length > QUIET_TYPE_MAX_LENGTH`, plus one unit case. This makes "hideable implies undoable" true by construction, not only true of the current catalog. It fails safe: such a type simply never quiets. — Priority: Low (fold in before ship; does not block QA)

#### Rulings on the Dev's seven differences
1. **`{ success: true, data: { changed } }`: approved.** It is additive, keeps the standard envelope, and makes the no-op visible to tests and to a future caller. The hook reads only `success`.
2. **`showAgain` → `{ found, changed }` via a state-limited update plus a head-only count: approved.** This is the SA B-4 suggestion, done in WR-1's shape. The second statement runs only when the update matched nothing, is user-scoped, and reads no row data. The extra round-trip happens only on the rare already-shown or no-row path. "A lapsed Not now row counts as a change" is correct: it is no longer effective, and resetting `run_from` to now only makes the next quiet stricter.
3. **Audit `entityId: null`: approved.** The undo is keyed on a type and has no insight id. Using `insight_id` from the state row would mean an extra read and would name a card the owner did not act on. There is precedent, and the type is in the details.
4. **Separate `QuietHiddenList.tsx`, also rendered under `AdvisorIdleCard`: approved,** for the same reason as B-5 ruling 3. An owner who has quieted every kind of advice would otherwise have no way back, which would break B1-R9 for the owner most likely to need it. It renders nothing with no types, so flag-off rendering is unchanged. Known small effect: when Show again brings back the first card, the idle branch unmounts, and the done line goes with it as the card appears. The card's return is the confirmation, so this is acceptable (see suggestions).
5. **Pattern in `visible/quietType.ts`: approved.** A `route.ts` may export only handlers, and sharing the constant means the WR-9 test checks what the route enforces. The module is pure.
6. **No family-label step: approved.** It matches the SA W-Q7 ruling (readable type id plus one `warn`, no new key). No family mapping exists to read, and building one would be new copy.
7. **`footer_one` / `footer_other`: approved.** §12 planned it this way, and it follows the dictionaries' convention.

**`quietGet.test.ts` running into the title read's fail-open path: acceptable, but tidy it (suggestion below).** Its flag-on cases now go through `withFallbackTitles`. With no `findTitlesByIds` on the mock, that throws inside the `try`, is caught, and logs one error, so the test still asserts what it claims (filtering, over-fetch, My Day). But a suite about the GET's filter now passes through an error branch by accident, which is the pattern CLAUDE.md warns about ("if a test only passes because the call fails"). The fail-open path is tested on purpose in `quietHiddenListTitles`, so `quietGet` does not need to exercise it.

#### Optimisation Suggestions
- `quietGet.test.ts`: add `findTitlesByIds: jest.fn().mockResolvedValue({ data: [], error: null })` to its `InsightRepository` mock, so its flag-on cases take the normal path. One line.
- `useInsights.showAgain`: on a 404 (the row is gone, for example after a purge between load and press), also call `fetchInsights()`, so the stale row leaves instead of showing an error that cannot clear. Optional, since 404 is near-impossible in practice.
- `QuietHiddenList.reason`: a dated state with a null `hiddenUntil` would read "Hidden: not relevant". `learnQuiet` should never report that combination as active, so this is cosmetic. Keying the reason on `state` alone, and leaving out the date when it is missing, would be strictly honest.
- Idle → card hand-off (ruling 4): if the owner wants the done line kept, lift `undone` into the hook. Not required.

#### Needs the owner
- **CR-B6-1:** keep or reword `insights.quiet.error` for a failed Show again (options above). Before ship, not before QA.
- Nothing else. ENV-B4 (task 6.6) stays as planned: after the deploy carrying B-6 is Ready, and after ENV-B1 / ENV-B2.

#### Code Approved for QA: Yes
QA covers the §12 acceptance lines on fixtures and unit tests, or on one preview through ENV-B5 only (designated test account only, never the chat eval account). The lines: "not relevant" still hidden at day 100 until Show again; after Show again the next card shows on the next load; the list names each type, its reason and until when; the keyboard path through the list. Also the manual critical path: footer singular and plural; Show list opens and focus moves into the list; Show again removes the row with the done line; a failed Show again keeps the row with the error line (force it with an offline network); the list under the idle card when every type is quiet; Hebrew right to left. CR-B6-2 is folded in before ship. CR-B6-1 goes to the owner through TL before ship.

### SA Code Review: Finalize

**Code Review by SA, 2026-12-09**
**Status:** 🔄 Fix Required (one migration change, CR-F-1, plus one missing env step, CR-F-2). Everything else is approved as written.

#### How it was checked
The uncommitted diff on `fix/learning-loop-phase-b-finalize` (21 tracked files, 7 new), read against §15b, the B-3 / B-5 / B-6 rulings, SA-B1-1 (`BUSINESS_OS_ADMIN_AI_ACTIVITY_SLICE_B1_WORKPLAN.md`), `supabase-ops` and CLAUDE.md. The two readers the indexes serve were read in `ClientSendDecisionRepository.ts` (`listAdminMessagesAllAccountsInWindow`, `listAdminEarlierMessagesForEntities`). Tests run with explicit paths: `app/api/business-os/insights/`, `components/business-os/insight/__tests__/`, `hooks/useInsights.test.tsx`, `lib/business-os/insight/`, `supabase/migrations/__tests__/`, `lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts`: **244 suites, 5,270 tests, all green**. `npm run lint:hooks` clean. `npx jest --clearCache` after. No full suite, tsc or build. `console.*`: 0 in every touched source file.

#### Ruling 1: partial indexes on `decision` vs generic plans (the §15b open question)
**Decided: neither index may have `decision` in its predicate. Change required (CR-F-1).**

- The window read (`decision IN (...)`, `created_at` range, `ORDER BY created_at, id`) is sent by PostgREST as a prepared statement, so after five executions Postgres may switch to a cached generic plan. A generic plan cannot prove `decision = ANY($1)` implies `decision IN ('pass','owner','refuse')`, so it cannot use the partial index and falls back to the scan this migration exists to remove. Once a generic plan wins, the custom-plan cost average stops updating, so it can stick until the next invalidation. "Likely fine" is not the bar SA-B1-1 set.
- The dev's alternative, `(decision, created_at, id)`, is **rejected for this read**. SA-B1-1 put `kind` first because that read is an equality on one value, so the index stays ordered by `created_at`. Here `decision` is an IN over three values: an index led by `decision` gives three separate `created_at` runs, so every 1,000-row page needs a sort again, which is half of what B-3 asked to fix.
- **Required shape:**
  1. `idx_client_send_decisions_admin_window` **non-partial** `(created_at, id)`. It serves the range and the order under any plan; `decision` is filtered on the heap. `hold` rows add negligible size at this volume.
  2. `idx_client_send_decisions_admin_lookback` `(job_id, entity_id, created_at) WHERE send_failed_at IS NULL`. Drop the `decision` part of the predicate. `.is('send_failed_at', null)` is rendered as a literal `IS NULL`, so the predicate can be proven under a generic plan; `decision` is filtered on the heap.
- What follows from it, in the same change: the migration header (drop "each predicate is the reader's own decision filter, word for word", and state the generic-plan reason with a pointer to this ruling); the `$post$` shape checks; the checker's two exact `pg_get_indexdef` strings and its row 1 / row 3 wording; §5, §15b, §16 and the insights module doc's "Admin reads" line ("two partial indexes" becomes "two indexes"). Pre-check row 3 (the decision CHECK) no longer guards anything the migration names: drop it or keep it as info, and update the row counts in the header and the test to match.
- **The text test** keeps the reader read-back. It changes to pin the ruling: the window index has **no** `WHERE`; the reader orders by `created_at` then `id` (already asserted); the lookback predicate is exactly `send_failed_at IS NULL` and the reader has `.is('send_failed_at', null)`; and **no 20261154 index predicate names `decision`**, with a failing fixture to show that check can fail.
- **Post-apply `EXPLAIN`:** not required. With this shape the plan choice no longer decides whether the index can be used. DO may run one read-only check as evidence (`begin read only; set local plan_cache_mode = force_generic_plan;` then `PREPARE` and `EXPLAIN EXECUTE` of the window read; `rollback;`). It is info only, never a gate.
- Plain `CREATE INDEX` (not CONCURRENTLY), `lock_timeout 1s`, one transaction, the 100,000-row pre-check gate, the order guard and the rollback are **approved as written**. The checker can fail before the apply (rows 1 to 4 FAIL while the names are free); after CR-F-1 it must still compare the exact definitions.

#### Ruling 2: the 500 on a failed press
**Acceptable as built; ship it.** It matches SA B-5 ruling 1: the press no longer answers 200 for a write that did not happen, the card stays (which is the true state), there is no "Hidden for a week" toast, no quiet spell, no audit row, and one `error` log. `details` only in development. The only caller is `useInsights.runAction` (checked), and `LiveDashboard` does not render the hook's `error`, so the English server message never reaches the screen and the dashboard does not turn into an error view.

The owner does see nothing on a failure: the button press does nothing. That is a UX gap, not a defect, and it is **not blocking**. No existing key fits word for word: `insights.quiet.error` talks about hidden advice, and `setup.clock.failed` / `scheduling.timeoff.failed` ("That did not save. Please try again.") belong to other screens. **Needs the owner (through TL):** either leave it silent, or add a toast with a new `insights.action.failed` key using the already-approved wording "That did not save. Please try again." (en / he / es from `setup.clock.failed`). Do not borrow another namespace's key, and add no new copy until the owner says yes.

#### Ruling 3: regression risk in the UI edits
No blocking regression found.
- **Focus:** `QuietQuestion` still focuses its region on mount. When the answer saves, the buttons unmount and focus falls to `body`, which was already the case before this round (the buttons were in the same `!done` branch). Suggestion below, not required. `QuietHiddenList`: the heading uses `hidden` when no row is left and still names the region through `aria-labelledby` (a hidden node referenced by id still gives the name). Correct.
- **RTL:** the one-row layout is flex with `space-between` and `direction` set from `isRTL`, so the answers go to the left in Hebrew. `paddingInlineEnd: 36px` keeps them clear of the absolutely placed `×` (`insetInlineEnd: 8px`). The Hebrew render test pins `rtl`.
- **Dark mode:** every new secondary is `transparent` with a `--v2-border` outline and `--v2-text-secondary` text: never the card's own `--v2-surface`, which was the dark-mode fault the old comment recorded. `ap-primary-lift` exists in `app/globals.css` with a dark variant.
- **Show again closing the banner:** only on success and only for the same type (functional `setQuietPrompt` update, so no stale closure). On a 404 or a failure it stays open. Tested.

#### Code Review Comments
1. **CR-F-1** `supabase/migrations/20261154_client_send_decisions_admin_read_indexes.sql` and its checker, pre-check, test and docs: index shapes as in ruling 1. Priority: **High** (blocks the apply, not QA of the UI).
2. **CR-F-2** Workplan §13: there is no env step for applying 20261154. Add **ENV-B6**: tier production, user-executes; when: any time after SA approval of CR-F-1 and the user's approval of the diff, before or after the merge (supabase-ops §4 case 1, no code depends on it); before-state: the pre-check (all gates `ok`) and the checker (rows 1 to 4 FAIL); probe: the checker, all gates `ok`; rollback: the rollback file, then the checker reads rows 1 to 4 FAIL again; optional info: the generic-plan `EXPLAIN` from ruling 1. Priority: **High** (docs only).
3. `components/business-os/insight/__tests__/oneDashboardOneButton.guard.test.ts`: the `describe` is still titled "the secondary is text, like the Needs-you card", and it now pins an outlined button. Rename it. Priority: Low.
4. §15b, "Owner UI round" row: it says the block above the card's secondary "still says 'text, not a box'". The tree no longer has that text (the comment now reads "OUTLINED, NEVER FILLED"). Correct the note. Priority: Low.
5. §5, the "Migration text test" line: the 20261154 test is listed next to 20261152's checks ("the CHECK texts, the RLS block, the revokes"), which do not apply to an index-only migration. Split the sentence. Priority: Low.

#### Optimisation Suggestions
- `QuietQuestion`: when the answer saves, move focus back to the region (`regionRef.current?.focus()`), so a keyboard user is not dropped to `body` when the buttons unmount. This was already the case before this round, so it is optional.
- The outlined secondary's `hover:border-[var(--v2-text-muted)]` cannot win over the inline `border` style, so the hover border never changes. This is copied as-is from the Needs-you lead row (`NeedsYouCard.tsx`), so the cards still match. If the owner wants a hover cue, fix all four buttons together by moving the border colour into a class. Do not fix just one.
- F.1 labels: shape is correct (36 keys in each language, parity green, no em dash, no `usted / su / sus`, full coverage pinned with a fixture that can fail). The wording is the owner's call, already listed under "Copy for owner approval".

#### Needs the owner
- The 36 labels (unchanged, already listed).
- Ruling 2: leave the failed press silent, or approve `insights.action.failed` with the existing wording.

#### Code Approved for QA: Yes, with conditions
The UI, route, hook, labels and docs go to QA now. Migration 20261154 is **not approved for apply** until CR-F-1 is done and SA re-reads the four SQL files and the test (a text re-check, no new review round). CR-F-2 and the Low items are folded in before ship.

### SA Re-check: Finalize CR-F-1

**Text re-check by SA, 2026-12-09**
**Status:** ✅ Code Approved. CR-F-1 and CR-F-2 are closed. Migration 20261154 is **approved for apply** as ENV-B6, once the user has approved the diff.

#### What was re-read
- **Migration** `20261154_client_send_decisions_admin_read_indexes.sql`: exactly the ruling 1 shapes. `idx_client_send_decisions_admin_window (created_at, id)` with no `WHERE`; `idx_client_send_decisions_admin_lookback (job_id, entity_id, created_at) WHERE send_failed_at IS NULL`. No predicate names `decision`. One transaction, `SET LOCAL lock_timeout = '1s'` before the order guard, `IF NOT EXISTS` on both, not CONCURRENTLY. The header gives the generic-plan reason and points at ruling 1. `$post$` checks the window index for `indpred IS NULL` and 2 columns, and the lookback for 3 columns with its predicate, parentheses stripped, equal to `send_failed_at IS NULL`. That matches what `pg_get_expr` writes (`(send_failed_at IS NULL)`).
- **Checker**: rows 1 and 3 compare the exact `pg_get_indexdef` strings. Both match what Postgres writes for these statements: the table schema-qualified, `USING btree`, and the partial predicate in parentheses. Rows 1 to 4 FAIL while the names are free, so the checker can fail. Rows 5 to 7 are unchanged. It is read-only, and the lookup does not raise.
- **Pre-check**: 6 gates and 2 info rows. The decision CHECK is now info row 7, which is what ruling 1 allowed. The 100,000-row gate (row 6) is unchanged. The header counts match the rows.
- **Rollback**: drops exactly the two indexes, `IF EXISTS`, with the 1s lock wait first, in one transaction. Nothing else.
- **Text test** (28 tests): pins the window index with no `WHERE`, the lookback predicate exactly `send_failed_at IS NULL`, and no predicate naming `decision`, with a fixture that shows the check can fail. It reads the readers' filters back from `ClientSendDecisionRepository.ts`, so `.is('send_failed_at', null)` and the window's `created_at` then `id` order cannot drift from the indexes.
- **`.gitattributes`**: four LF lines, appended only.
- **ENV-B6 (§13)**: matches CR-F-2 point for point: tier, timing, before-state, probe, rollback with re-probe, and the generic-plan `EXPLAIN` as optional info. No IDs or secret locations. §5, §15b, §16 and the insights module doc's "Admin reads" line agree with the new shapes.

#### Other fix items, checked for regressions
- **Ruling 2 / OB-13**: `handleDismiss` and `handleSnooze` show `toast.error` only when `onAction` returns `false`. A failed Not now returns before the success toast. `insights.action.failed` matches `setup.clock.failed` word for word in en / he / es.
- **QuietQuestion focus**: after a saved answer, focus goes to `regionRef`, which has `tabIndex={-1}`. On error the buttons stay, so focus is not moved.
- **Hover cue**: all four outlined secondaries carry `border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)]` with no inline `border` (the advisor card's secondary, QuietQuestion's Not now, Show again in `QuietHiddenList`, and both "open contact" buttons in `NeedsYouCard`). The underlined link-style button in `QuietHiddenList` keeps `border: 'none'` correctly, because it is not one of the four.
- `console.*`: 0 in all four component files.

#### Tests
Run with explicit paths: the 20261154 text test, `components/business-os/insight/__tests__/` and `components/business-os/__tests__/everyPressableWearsOneColour.guard.test.ts`. **40 suites, 450 tests, all green.** `npx jest --clearCache` after. No tsc, build, full suite or DB access.

#### Remaining (non-blocking)
1. `supabase/migrations/__tests__/client-send-decisions-admin-read-indexes.migration.test.ts`, the window-read test: the inline comment "No other row filter: the index predicate holds every row the read can return." is stale, because the window index no longer has a predicate. The assertion under it is still useful, since it pins the reader's filter set. Reword the comment, for example "No other row filter: decision is the only column filtered on the heap." Priority: Low. It does not block the apply or ship.
2. The 2026-12-09 "Finalize round (Dev)" Change History row still says "two partial indexes". That row is a dated history entry and the later rows record the reshape, so leave it as written.

#### Code Approved for QA: Yes. Migration 20261154 approved for ENV-B6.

---

## QA Testing Report

### QA: Finalize

**QA — 2026-12-09**
**Test mode:** full
**Strategy used:** A (Jest unit, render and source-level guards) + B (route tests with mocked Supabase) + reading of the diff, the SQL files and the docs. D (manual browser check) is owed, see below: Playwright is not installed, and this pass had no browser.
**Focus:** ui, api, schema (migration text), docs
**Skipped:** the live browser check (owed, below); any DB access (the checker's "rows 1 to 4 FAIL before apply" was verified by reading, as briefed); full suite, tsc, build (not asked)
**Input source:** prompt (TL brief: §15b, F.1 to F.7, SA Code Review: Finalize and its fixes, OB-12, OB-13)

Read: the uncommitted diff on `fix/learning-loop-phase-b-finalize` (route, hook, the four UI files, the three dictionaries, `quietType.ts`, the four 20261154 SQL files, `.gitattributes`, the docs), against §15b, the approved label table and OB-12 / OB-13. No code was edited.

#### Test Coverage
| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| QuietQuestion: one row, words at the start, buttons at the end, wraps | ✅ | Pass | One flex row `justify-content: space-between`, `flex-wrap: wrap`, words `flex: 1 1 260px`; render test pins the shared wrapping row |
| QuietQuestion: primary filled `--v2-primary`, secondary outlined | ✅ | Pass | Primary `background: var(--v2-primary)`, white text; Not now transparent with `border border-[var(--v2-border)] hover:border-[var(--v2-text-muted)]`; render test plus source pin (jsdom drops `var()`) |
| Focus returns to the region after an answer saves | ✅ | Pass | `regionRef.current?.focus()` after the done phase is set; the region has `tabIndex={-1}`, `role="region"`, `aria-labelledby`; render test "after an answer saves, focus goes back to the question" |
| Outlined "לא עכשיו" / "הבנתי" on the advisor card; "להציג שוב" in the hidden list; both Needs-you "open contact" buttons; hover class works (no inline border) | ✅ | Pass | All five buttons in the four files carry the border as a class, inline `border` removed from each; `oneDashboardOneButton.guard` pins the class and that no hover-border class sits beside an inline border (failing fixture); `everyPressableWearsOneColour.guard` green |
| Show again closes only the same-type question banner, on success only | ✅ | Pass | `setQuietPrompt(open => open?.recommendationType === type ? null : open)` after the success branch; 404 and 500 return before it. Hook tests: same type closes, another type stays, failure leaves it |
| Hidden-list heading hidden when no row is left | ✅ | Pass | `<p id={titleId} hidden={count === 0}>`, still in the DOM as the region's label; render test "the heading shows over rows and hides once the last row is shown again" |
| Failed Dismiss / Not now / Got it: route 500, `details` dev-only | ✅ | Pass | `pressNotSaved` right after each write, before the success log and the quiet spell; `details` only when `NODE_ENV === 'development'`; one error log. `quietPress.test.ts` "a press that did not save" (flag on and off, no details, one error line, no quiet read, no audit; dev details) |
| Failed press: card stays, `insights.action.failed` error toast, no "Hidden for a week" | ✅ | Pass | `runAction` returns false on `success: false` (no reload, no removal), `handleInsightAction` passes it back; `handleDismiss` / `handleSnooze` toast the error and Not now returns before the success toast. `aFailedPressSaysSo.render.test.tsx` (5) |
| 36 labels in en / he / es exactly as the approved table | ✅ | Pass | QA script compared every en and he value in the 3 dictionaries to the approved table: 36 of 36 rows found, **0 mismatches**, each key defined once per file. Spanish read by hand: all 36 present, "tú" form ("tu clientela"), no "usted" |
| Full label coverage pinned; no em dash | ✅ | Pass | `quietType.test` WR-12 coverage and the failing fixture green; 0 em / en dashes in the 36 values and 0 `—` in added dictionary lines |
| `insights.action.failed` equals the approved `setup.clock.failed` (OB-13) | ✅ | Pass | Identical in en, he and es (checked by script and by the render test) |
| Hook tests | ✅ | Pass | `hooks/useInsights.test.tsx` (16): question opens only on a Dismiss / Not now with `askQuiet` and a type; `answerQuiet` true / false / network error; `showAgain` success, 404, 500, network error, same-type close, other type stays |
| Migration 20261154 text test | ✅ | Pass | 28 tests (verbose run): window `(created_at, id)` with no `WHERE`; lookback `(job_id, entity_id, created_at) WHERE send_failed_at IS NULL`; no predicate names `decision` (with a failing fixture); readers' filters read back from `ClientSendDecisionRepository.ts` (`.is('send_failed_at', null)` on the lookback, `created_at` then `id` order on the window). By reading: the migration matches, one transaction, `lock_timeout` first, order guard and `$post$` |
| Checker rows 1 to 4 FAIL before apply | ✅ (by reading) | Pass | Rows 1 and 3 are `EXISTS` over `pg_get_indexdef` for the two new names, rows 2 and 4 `EXISTS` over `indisvalid AND indisready`: with neither index present all four are false and read FAIL. Rows 5 to 7 read ok on a database with 20261145. Read-only, no function that can raise. Rollback drops exactly the two indexes |
| Docs updated | ✅ | Pass | `BUSINESS_OS_INSIGHTS_MODULE.md`: new "Advisor quieting" and "Held sends" sections, "Admin reads" line with the ruling 1 shapes, Change History row. `FEATURE_FLAGS.md` 1.28.1 (ENV-B4 set, verification pending). Requirement status and OB-12 / OB-13 rows |
| `console.*` in touched source files | ✅ | Pass | 0 in route, hook, the four UI files and `quietType.ts` |

#### Issues Found

##### Bugs (must fix before commit)
None.

##### Performance Issues (should fix)
None.

##### Edge Cases (nice to fix)
1. **Stale "awaits owner approval" on the F.1 task line**: §15 F.1 still reads "**Copy approved by the owner 2026-12-09 (OB-12)**" although OB-12 recorded the approval and the copy section heading says APPROVED. File: this workplan, F.1 line. Severity: Low (doc only).
2. **Requirement Change History row for the finalize round** still says the labels are "new copy, awaiting owner approval" and the workplan's "Finalize round (Dev)" history row says "two partial indexes". Both are history rows dated the same day and later rows record OB-12 and CR-F-1, so this is acceptable as history; a one-word "(since approved, OB-12)" / "(reshaped, CR-F-1)" would stop a reader taking them as current. Severity: Low (doc only).

#### Owed manual check (localhost, after ship; flag on, the owner's designated test account only, never the chat eval account b509258d)
1. Desktop, Hebrew and English: the question banner is one row (words start, two buttons end) and wraps on a narrow window; "לא רלוונטי" filled, "לא עכשיו" outlined; hovering each outlined secondary (card, question, Show again, both Needs-you "open contact") darkens the border, light and dark mode.
2. Answer the question with the keyboard: focus lands on the banner, not the page body.
3. Show again on the type the open banner is about: the banner closes; on another type it stays. Show the last row again: the list heading disappears, the "will show again" line stays.
4. A failed press cannot be forced safely on localhost (it runs against production, per standing memory); the 500 path stays covered by the route and render tests only.

#### Test Outputs / Logs
```text
npx jest --ci app/api/business-os/insights/ components/business-os/insight/__tests__/ \
  components/business-os/__tests__/everyPressableWearsOneColour.guard.test.ts hooks/useInsights.test.tsx \
  lib/business-os/insight/ supabase/migrations/__tests__/ \
  lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts lib/repositories/__tests__/
Test Suites: 413 passed, 413 total
Tests:       8950 passed, 8950 total

npx jest --ci --verbose supabase/migrations/__tests__/client-send-decisions-admin-read-indexes.migration.test.ts
Tests:       28 passed, 28 total

npm run lint:hooks        -> exit 0, no output (max-warnings 0)

NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>
Test Suites: 413 passed, 413 total
Tests:       8950 passed, 8950 total
record files: 11, refusal lines (non-{"worker"}): 0

Label check (QA script, approved table vs en.ts / he.ts): table rows 36, mismatches 0;
insights.action.failed == setup.clock.failed in en, he, es
```
Afterwards the Jest cache was cleared (`npx jest --clearCache`) and the scratch record dir and logs were deleted.

#### Final Status
- [x] All acceptance criteria pass — ready for commit (the two Low doc edge cases can be folded in by Dev; the manual browser check above is owed after ship; migration 20261154 apply stays ENV-B6, after the user approves the diff)
- [ ] Issues found — Dev must address before commit

### QA: B-6

**QA, 2026-12-09**
**Test mode:** full (the §12 acceptance lines, the SA code review B-6 "QA covers" list, OB-11 / CR-B6-1 copy, CR-B6-2), plus a regression run over every test under `lib/business-os/insight/`, `app/api/business-os/insights/`, the insight components, `lib/audit/` and the B-4 repository guards
**Strategy used:** A (Jest units and route tests on an in-memory table, render tests, source guards), two QA scratch suites for points the repo does not pin (deleted after the run), a mechanical copy compare against requirement 5.3, and a read of every B-6 source change. No preview, no database. The flag was never set anywhere outside Jest's own `process.env` (WR-7: fixtures only, so ENV-B5 was not used)
**Focus:** api, ui, security, schema
**Skipped:** the manual browser check (owed, see below); `test:bos-entitlements` (no B-6 file imports `lib/business-os/entitlements/`, checked); tsc, build and the full suite (per instruction). `MutateExecutor.ts` and `sendPortalDoor.ts` were not reviewed (another session)
**Input source:** prompt (TL brief)

#### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| Undo route order: 401 before anything is read | ✅ | Pass | `quiet/route.test` (nothing read, nothing written); scratch: 401 comes before body parsing, even with a bad type |
| 400 on a malformed type, no write | ✅ | Pass | 8 shapes (upper case, space, dash, quote, empty, missing, not a string, 201 characters) plus a body that is not JSON; `showAgain` never called |
| 500 on a write failure: `details` only in development, no audit, row unchanged | ✅ | Pass | Repo test pins the production side (no `details`, the host string absent). **Scratch QA test** pins the development side for both 500 paths (repository error and thrown): `details` is present in development and absent otherwise |
| 404 `not_found` with no write, including a type that exists only for another owner | ✅ | Pass | Her row is byte-identical; the repository is called with the session id even when the body carries a `userId` (scratch); no audit |
| Already shown: 200 `{ changed: false }`, `run_from` untouched, no audit | ✅ | Pass | Route test and repository test (state-limited update, then a head-only count); scratch confirms the exact body `{ success: true, data: { changed: false } }` |
| Happy path: 200 `{ changed: true }`, `shown`, no date, `run_from` = now, one non-blocking audit with the type only | ✅ | Pass | Each of the three quiet states ends; only her row for that type changes; audit details `{ recommendationType }` only, `entityId: null`; a failing audit still answers 200 with one error line |
| Undo never reads the flag (W-Q10) | ✅ | Pass | Works with the flag absent and `false`; `quietIsPlatformWide` source rule; scratch: the flag reader mocked and never called |
| Flag off: GET unchanged, nothing renders | ✅ | Pass | `quietHiddenListTitles` "flag off" (no quiet read, no title read); `quietGet` flag-off cases; `QuietHiddenList` renders nothing for `types: []` in the card and under the idle card (read) |
| Fallback titles: one batched read per request, user-scoped, `id, title` only, fail-open | ✅ | Pass | `findTitlesByIds` (3: `.select('id, title')`, `.eq('user_id')`, `.in('id')` de-duplicated, empty list reads nothing, errors returned); GET: another owner's id comes back untitled; failing or throwing read gives one error line and titles null, cards filtered as before; nothing quiet means no read |
| Label order: static, then her card title, then readable id with one `warn` | ✅ | Pass | `quietType.test` in en / he / es; GET warns once per type with neither (W-Q7), never for a labelled type; render test checks the order on screen |
| WR-9: all 50 detector ids and all 10 story ids pass the pattern; a bad id fails | ✅ | Pass | The walk is not vacuous and has a failing fixture; the route imports the same constant |
| CR-B6-2: a stored type the undo cannot reach never starts a spell | ✅ | Pass | `quietPress`: a bad shape and a 201-character type: the press stands, nothing read or written, no audit, one warn. Read: the guard sits before the `try`; `insights.detector_id` is `TEXT NOT NULL`, so `type.length` cannot meet a null |
| After Show again, three new passes are needed | ✅ | Pass | Acceptance case through the real `learnQuiet`: the 3 passes before the undo count 0, 2 after it count 2, 3 after it count 3 |
| "Not relevant" still hidden at day 100 until Show again | ✅ | Pass | `quietPart.test` (day 100, past the 90-day window) plus the route's `quiet_not_relevant` → `shown` case |
| Footer: one at 1, other at 2 | ✅ | Pass | Render test, en and he |
| Both row kinds; date in the owner's language and business timezone | ✅ | Pass | Render: "Hidden: not relevant" and "Hidden until {date}", with a date that crosses midnight in Asia/Jerusalem |
| Keyboard path: Show list opens a labelled region that takes focus; each Show again names its type | ✅ | Pass | `aria-expanded`, `aria-controls`, region `aria-labelledby`, focus moves in, `aria-describedby` on each button |
| Show again success: done line, row leaves after the reload, line kept when the list empties | ✅ | Pass | Render test |
| Failed Show again shows the OB-11 line exactly and keeps the row | ✅ | Pass | Render test pins `insights.quiet.error` text in all three languages; the row stays and can be retried |
| List under the idle card | ⚠️ | Pass by reading | `LiveDashboard` renders `QuietHiddenList` after `AdvisorIdleCard` in the empty-carousel branch. No automated test; in the owed manual check |
| Hook refetches after a 404 | ✅ | Pass (scratch) | **Scratch QA hook test** (`renderHook`, mocked `fetch`): success returns true and reloads once; 404 returns false and reloads once; 500 and a network error return false with no reload. POST goes to `/api/business-os/insights/quiet` |
| Copy: the 8 B-6 keys and the reworded `insights.quiet.error`, exact in en / he / es, no em dash, gender-neutral Hebrew | ✅ | Pass | QA script compared 9 keys x 3 languages against requirement 5.3: 27 / 27 exact, 0 em or en dashes. Hebrew is passive or infinitive (מוסתר, יוצגו, להציג, כדאי לנסות). No dash in `QuietHiddenList.tsx`. `dictionariesStayInStep` green |
| B-5's `quietGet.test.ts` uses the real title-read path | ✅ | Pass | Its `InsightRepository` mock now has `findTitlesByIds` resolving `{ data: [], error: null }`; 12 / 12 green, and its fail-open case asserts exactly one error line |
| Audit registration | ✅ | Pass | `BOS_ADVISOR_QUIET_UNDONE` in `events.ts` and `eventAudience.ts` (`bos`); `eventAudience.test` counts pinned |
| `console.*` in touched files | ✅ | Pass | 0 in the undo route, `quietType.ts`, `QuietHiddenList.tsx`, `useInsights.ts`, `insights/route.ts`, `InsightRepository.ts`, `AdvisorQuietStateRepository.ts`, `InsightAdvisorCard.tsx`, `LiveDashboard.tsx`, `events.ts`, `eventAudience.ts` |

#### Issues Found

**Bugs (must fix before commit):** none.

**Performance issues:** none. The title read is one batched, bounded query, and only runs when something is quiet.

**Edge cases (nice to fix):**
1. **The development-only `details` on the undo route's 500 is not pinned in the repo.** Only the production side is asserted. QA checked the development side with a scratch test (since deleted). Low.
2. **`useInsights.showAgain` has no repo test.** The 404 reload, and no reload on 500 or a network error, were checked by a scratch hook test only (since deleted). Same gap as B-5 edge case 1. Low.
3. **The hook's 404 comment names the wrong case.** It says "another tab already brought it back", but that case answers 200 `{ changed: false }` (the row exists, already shown), not 404. 404 means no row at all, for example after a purge. The behaviour is right; only the comment is misleading. Low.
4. **Reason keyed on `hiddenUntil`** (SA cosmetic suggestion, still open): a dated state with a null date would read "Hidden: not relevant". `learnQuiet` never reports that combination, so it cannot show today. Low.
5. **The list under the idle card has no automated test** (read only). It is in the manual check.

#### Owed manual check (localhost, after ship; flag on in `.env.local`, owner's designated test account only, never the chat eval account b509258d)

This is an environment change and goes through `env-change-protocol`. Localhost runs against the production database, so 20261152 (ENV-B1) must be applied first. Remove the variable afterwards. Steps:
1. With the flag absent: no footer or list anywhere on the dashboard. In the GET, `quiet` is `{ enabled: false, types: [] }`.
2. With the flag on: quiet one type (three presses, any answer). Check the footer says "1 kind of advice hidden". Quiet a second type and check it says "2 kinds of advice hidden".
3. Press Show list using the keyboard. Check focus moves into the list ("Hidden advice"), and each row shows its label, its reason and its date in her language and business timezone.
4. Press Show again. Check the done line shows, the row leaves, and the type's next card is back on the next load.
5. Force a failure (go offline in DevTools) and press Show again. Check the line "That didn't save. This kind of advice is still hidden. Please try again." shows and the row stays.
6. Quiet every type on screen until the idle card shows. Check the list sits under it and Show again works from there.
7. Repeat in Hebrew. Check it renders right to left.

#### Test Outputs / Logs

```text
npx jest --ci app/api/business-os/insights/ lib/business-os/insight/ components/business-os/insight/__tests__/
  lib/audit/__tests__/ lib/repositories/__tests__/AdvisorQuietStateRepository.test.ts
  lib/repositories/__tests__/oneWriterPerStore.guard.test.ts lib/repositories/__tests__/rangeCap
  lib/business-os/__tests__/dictionariesStayInStep.guard.test.ts
Test Suites: 192 passed, 192 total
Tests:       2312 passed, 2312 total          (7.9 s)

B-6 and touched suites (verbose): quiet/route 23, quietHiddenListTitles 8, quietPress 28, quietGet 12,
quietType 10, findTitlesByIds 3, QuietHiddenList.render 14, AdvisorQuietStateRepository 22,
quietIsPlatformWide 7 = 127 passed

QA scratch (deleted): route dev-details / order / W-Q10 5, hook showAgain 4 = 9 passed
Copy compare (QA script): 9 keys x 3 languages = 27 exact, 0 dashes
npm run lint:hooks                              clean (exit 0)
NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>
Test Suites: 192 passed; Tests: 2312 passed; 11 record files, non-{"worker" lines: 0
npx jest --clearCache; scratch tests and record dir deleted
```

#### Final Status
- [x] All acceptance criteria tested on fixtures pass. Ready for commit as far as the unit evidence goes. CR-B6-1 (OB-11) and CR-B6-2 are in the code and verified. The manual localhost check above is owed after ship, and ENV-B4 stays with the owner or DO.
- [ ] Issues found: none that block. Five low edge cases are recorded for Dev / TL.

### QA: B-5

**QA, 2026-12-09**
**Test mode:** full (the §11 acceptance lines that need no hidden list, SA code review B-5 "QA covers" list, OB-10 / CR-B5-2 copy), plus regression over every test under `lib/business-os/insight/`, the insight components and `lib/audit/`
**Strategy used:** A (Jest units, route tests with mocked repositories and `learnQuiet`, render tests, source guards) and a read of every B-5 source change. No preview, no database, flag never set anywhere (WR-7: fixtures only, so ENV-B5 was not used)
**Focus:** api, ui, security
**Skipped:** the manual browser check (owed, see below); `test:bos-entitlements` (no B-5 file imports `lib/business-os/entitlements/`, checked); tsc, build, full suite (per instruction)
**Input source:** prompt (TL brief)

**Tree note.** Results below are the tree as of 09:11 on 2026-12-09. B-6 started editing in this folder during the pass: `route.ts` changed at 09:14 (GET `quiet.types` now carries `quietTypesForList` with fallback titles) and `lib/business-os/insight/visible/quietType.ts` is new. Neither was part of this pass; B-6's QA owns them, including whether `quietGet.test.ts` still holds. `MutateExecutor.ts` and `sendPortalDoor.ts` were not reviewed. **Process note:** one scratch-file run (the RTL check below) missed its path filter and Jest ran the whole suite (113 s, 121 failures in suites unrelated to B-5, for example `TokenBudgetManager` timeouts). That run was a mistake, not a requested result, and it is not counted. Nothing in the tree was changed by it.

#### Test Coverage

| Acceptance criterion | Tested? | Result | Notes |
|---|---|---|---|
| Flag absent: GET unchanged apart from `quiet: { enabled: false, types: [] }` (B-4 carry-over); no quiet read | ✅ | Pass | `quietGet`: no quiet read, `findActive` gets exactly `limit`, My Day called with one argument, response keys are the old ones plus `quiet`. Read: `withoutQuiet` with an empty set returns the same array |
| Flag absent: press unchanged, nothing read or written | ✅ | Pass | `quietPress` flag off ×4 (third dismiss, third Not now, `"false"` is off): `learnQuiet` and `startSpell` never called, body as before. `quiet_answer` → 409 `quieting_off` after the ownership read, no write |
| Third advisor press starts the spell, `run_from` = database time of the press (WR-2) | ✅ | Pass | dismiss and snooze: `startSpell(..., runEndsAt[type], now)`, `askQuiet: true`, one audit; history read once per press, for the pressed type, as this user (W-Q9) |
| No spell: run of 2, `approved` resets, already quiet, lost race, quiet state or history unreadable, press write failed, spell write failed | ✅ | Pass | each a case; fails open with one error line; exposures neither count nor break the run |
| Question once, exactly two answers | ✅ | Pass | render: two buttons by label (Not relevant, Not now) plus the labelled close; server sets `askQuiet` only on the press that started the spell, a quiet type is never re-spelled |
| Both done lines; closing sends nothing | ✅ | Pass | render: each answer posts once and shows its own `role="status"` line; close calls `onClose` only, `onAnswer` never |
| Failed answer shows `answerError`, never "Nothing was hidden" (OB-10) | ✅ | Pass | render test (en), plus a scratch QA test in Hebrew: alert text equals `he['insights.quiet.answerError']`, the `insights.quiet.error` text is absent, both answers kept |
| Question above the idle card after the last card's press | ⚠️ | Pass by reading | `LiveDashboard` renders `QuietQuestion` above `AdvisorIdleCard` when `advisorInsights` is empty and `quietPrompt` is set. No automated test; in the owed manual check |
| Quiet types off the carousel, before projections / outcomes / surfaced mark | ✅ | Pass | `quietGet`: filtered, hidden card not marked surfaced, over-fetch by quiet count, capped at 50, `?status=` unfiltered |
| Stories: own type `correlated_<patternId>` only | ✅ | Pass | `quietGet` story typing; `quietFilter` (10 cases: SB-5 rules 1 to 4, no detector id never dropped, input not mutated) |
| My Day filtered in memory, query unchanged (WR-4) | ✅ | Pass | `myDayLeavesQuietOut` (4, incl. recording-client query identical with and without), `quietIsDisplayOnly` source rule |
| Needs-you and held never quieted (OB-1) | ✅ | Pass | `quietNeverTouchesNeedsYou` (source rule + three Needs-you Not now / three held Don't send give no run, three advisor presses give 3); `quietPress` Needs-you / held rows. Read: Needs-you renders from `gaps`, not the insights list |
| Tenant isolation: another owner's insight id → 404, no write | ✅ | Pass | `quietPress`; type and id come only from `findById(insightId, user.id)`; a body `recommendationType` is stripped by Zod |
| Answer route status order 401 → 400 → 404 → 409 off → write → 500 → 409 no open question → audit → `{ state }` | ✅ | Pass | each step a case (401 before any read; 400 no answer, third answer, bad uuid; 500 nothing audited; no `hiddenUntil`) |
| Audit non-blocking, ids / type / answer only | ✅ | Pass | failing audit never fails the press; details `{ recommendationType, insightId }` (+ `answer`), entity `settings`; `events.ts` comment now says `settings` (CR-B5-1 folded in); `eventAudience` counts pinned |
| Copy exact in en / he / es, no em dash, gender-neutral | ✅ | Pass | QA script compared all eight keys (incl. `answerError`) character for character against requirement 5.3 in all three languages: 24 / 24 exact, no em or en dash; none in `QuietQuestion.tsx`. Hebrew is passive / infinitive throughout |
| Hebrew renders RTL in the component | ✅ | Pass (scratch test) | With `isRTL: true` the region renders `style.direction: rtl` and the Hebrew copy. No `dir` attribute: it uses CSS `direction`, the same way `InsightAdvisorCard` does. The repo's render test only mocks `isRTL: false` (edge case 2) |
| Detect run, briefing and chat never read quiet state (SB-5, WR-3, P-3) | ✅ | Pass | `quietIsDisplayOnly` (15, incl. chat folders, `buildLearned` without the reader, detect cron and `DetectorEngine`), `briefingReadsNoAdvisorCards` (3) |
| Platform-wide switch only (OB-4) | ✅ | Pass | `quietIsPlatformWide` (6) |
| `console.*` in touched files | ✅ | Pass | 0 in `route.ts`, `useInsights.ts`, `QuietQuestion.tsx`, `quietFilter.ts`, `AutonomousWorkFeed.ts` |

#### Issues Found

**Bugs (must fix before commit):** none.

**Performance issues:** none new. (SA's optional notes stand: the quiet read on `?status=`, and no trim back to `limit` after `withoutQuiet`.)

**Edge cases (nice to fix):**
1. **The hook has no test.** Nothing tests that `runAction` sets `quietPrompt` only on a dismiss / snooze answered with `askQuiet: true`, or that `answerQuiet` returns false on a network error. It is covered by reading and by the owed manual check. Low.
2. **RTL is not pinned in the repo.** `QuietQuestion.render.test.tsx` mocks `isRTL: false` only. QA verified `direction: rtl` with a scratch test (since deleted). A one-case addition would pin it. Low.
3. **Two messages on the third Not now.** The card's existing toast says "Hidden for a week." and the question's flow says 30 days (unanswered or Not now). Both are true: the snooze is a week, and the type spell is 30 days. Still, the owner reads both at once. Worth a look in the manual check. Not a code defect.
4. **The done line stays until closed.** `quietPrompt` is cleared only by close, so the question, or its done line, sits above every following card until the owner closes it, or until the next load. This is by design, since closing sends nothing. Note it for the manual check.

#### Owed manual check (localhost, flag on, owner's designated test account only, never the chat eval account b509258d)

This environment change goes through the `env-change-protocol` skill. Localhost runs against the production database, so 20261152 must already be applied (ENV-B1). Steps:
1. With `ADVISOR_QUIETING_ENABLED` absent, check the dashboard looks as before. In the GET, `quiet.enabled` is `false`.
2. With it set to `true`, press Dismiss / Not now on three cards of one type in a row. Check the question shows once, with exactly two answers, and focus lands on it.
3. Answer Not relevant, and on another type Not now. Check each done line.
4. Close a third question without answering, and check no request is sent.
5. Make the third press on the last card. Check the question sits above the idle card.
6. Repeat in Hebrew. Check it renders right to left.
7. After a reload, check the quiet type is gone from the carousel and from My Day, and that Needs-you and held sends are untouched.
8. Remove the variable afterwards.

#### Test Outputs / Logs

```text
npx jest <the brief's paths> --ci
Test Suites: 185 passed, 185 total
Tests:       2204 passed, 2204 total          (7.6 s)

B-5 suites (verbose): quietPress 26, quietGet 12, quietFilter 10, myDayLeavesQuietOut 4,
QuietQuestion.render 15, quietNeverTouchesNeedsYou 6, quietIsPlatformWide 6,
quietIsDisplayOnly 15, briefingReadsNoAdvisorCards 3  = 97 passed

npm run lint:hooks                              clean (exit 0, no output)
NO_NETWORK_RECORD_DIR=<scratch> npx jest --config jest.gate.config.js --ci <same paths>
Test Suites: 185 passed; Tests: 2204 passed; 11 record files, non-{"worker" lines: 0
Copy compare (QA script): 8 keys x 3 languages = 24 exact, 0 dashes
Scratch RTL test (he, isRTL true): 1 passed; style.direction = rtl, answerError shown, error line absent
npx jest --clearCache; scratch deleted
```

#### Final Status
- [x] All acceptance criteria tested on fixtures pass. Ready for commit as far as the unit evidence goes. The manual localhost check above is owed before ship, and CR-B5-2 is settled (OB-10, in the code).
- [ ] Issues found: none that block. Four low edge cases are recorded for Dev / TL.

### QA: B-4

**QA, 2026-12-09**
**Test mode:** full (the §10 acceptance, SA conditions WR-1, WR-2, WR-3, WR-8, CR-B4-1 to CR-B4-3), plus regression over the purge, export, migration, cleanup-generator, repository-guard and environment suites
**Strategy used:** A (Jest units and source guards) and a read of every B-4 SQL file; no database. Migrations are not applied (ENV-B1 / ENV-B2 are the owner's paste), so "checker fails before / ok after" is checked by reading the SQL, not by running it
**Focus:** schema, security, pipeline-adjacent learn module
**Skipped:** applying 20261152 / 20261153 and running their pre-checks and checkers (no DB writes; deploy-time steps); the "dashboard byte-identical with the flag off" fixture (nothing reads the flag or the quiet reader in B-4, so there is no code path to compare; it belongs to B-5); tsc, build, full suite (per instruction)
**Input source:** prompt (TL brief)

**Tree note.** B-5 started editing in the same folder during this pass (`lib/business-os/insight/visible/quietFilter.ts` and its test, `AutonomousWorkFeed.ts`, `lib/audit/*`, all modified on 2026-12-09 from 08:54). The B-4 files tested were last modified on 2026-12-08 (21:24 to 21:40) and did not change during this pass. No B-5 file is in the paths run below. `MutateExecutor.ts` and `sendPortalDoor.ts` were not reviewed.

#### Test Coverage
| Acceptance criterion / condition | Tested? | Result | Notes |
|---|---|---|---|
| 20261152: one `BEGIN; ... COMMIT;`, order guard first | ✅ | Pass | `DO $order_guard$` refuses unless `public.insights`, `public.business_profiles`, `auth.users` exist, before any DDL |
| 20261152: RLS on, exactly one owner SELECT policy using `(select auth.uid())` (CR-B4-2) | ✅ | Pass | `TO authenticated USING ((select auth.uid()) = user_id)`; the post-condition refuses unless exactly one policy exists |
| 20261152: revokes and grants | ✅ | Pass | `REVOKE ALL ... FROM anon`; `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ... FROM authenticated`; `GRANT ALL ... TO service_role` |
| 20261152: post-condition | ✅ | Pass | Table, RLS, one policy, no client write and no anon SELECT, insight FK named `advisor_quiet_state_insight_id_fkey` |
| 20261152: no function, no trigger, no definer phrase; no `into` | ✅ | Pass | A case-insensitive grep for `security definer` and the word `into` over the migration, pre-check, checker and rollback finds nothing; `security-definer-surface` and the migration text test are green |
| Checker can fail before the apply (every gate needs the table) | ✅ | Pass (by reading) | Row 1 `to_regclass` is NULL; rows 2 to 11 read `cols` / `cons` filtered on a NULL oid, so counts are 0 and every `EXISTS` is false; row 12 `coalesce(..., false)`; row 13 needs a count of 1; rows 14 to 16 start with `rel.oid IS NOT NULL`; row 17 (info) is guarded by `CASE`, so nothing raises before the apply. Rows 1 to 16 read FAIL |
| Rollback WR-8 wording | ✅ | Pass, with one observation | Empty before ENV-B4; after it no known undo for data; Not relevant answers lost, cards return, fail-open; flag off first; 20261153 rolled back first. Observation 1 below |
| CR-B4-1 header (one sitting, the window, step 0) | ✅ | Pass | Header names the fail-closed window (Danger Zone, admin delete and anonymise, self-service deletion) and step 0 with the row 1 stop rule |
| 20261153 = 20261148 body plus the additions; chain and stamp | ✅ | Pass | A CR-stripped diff with ordinals normalised shows only: the header lines, one step A row (`advisor_quiet_state`, `user_id`) and one tenancy-key row per mode, the two G-18 review rows (`advisor_quiet_state_business_fk`, `advisor_quiet_state_insight_id_fkey`, owner column `user_id`), renumbered ordinals, and the stamp `b539a94df6677165` -> `49ea0b3534cde1b2`. Rollback restores 20261148. `testAccountCleanupSql` (committed SQL equals regenerated) green |
| `AdvisorQuietStateRepository` WR-1 | ✅ | Pass | Insert first; update only on `23505`; `.eq('state','shown')` then `.in(dated).lt('hidden_until', now)`; each `{ count: 'exact' }`, no `.or()`, no `.select()`; `started = count === 1`. `answer` and `showAgain` same shape. `.eq('user_id', userId)` on every select and update (the insert carries `user_id` in the row). No delete, no upsert. Repository test green |
| `learnQuiet` WR-2 (database time) | ✅ | Pass | `runEndsAt[type] = events[0].at`, which is the row's `created_at` as read; exclusion is `at <= runFrom`; `quietPart.test` covers a triggering row later than the app's `now` |
| WR-3: no default reader; detect cron, chat, briefing never read quiet state | ✅ | Pass | `AttentionReaders.quietState` optional with no default, `quiet` absent (not null) without it; `buildLearned.ts` unchanged and calls `learnAttention(supabase, userId, now)`; `learnQuiet` requires `readers.quietState`. `quietIsDisplayOnly.guard` covers `buildLearned`, `buildBusinessState`, `DetectorEngine`, the insight-detect cron, briefing files and, per CR-B4-3, `lib/business-os/chat`, `lib/business-os/bizql` and every `app/api/business-os/chat*` folder |
| `learned.attention.quiet` absent from the detect cron's state | ✅ | Pass (source) | Follows from the line above; pinned by the guard |
| Flag `isAdvisorQuietingEnabled` off by default, correct name, documented | ✅ | Pass | `parseBooleanFlag(process.env.ADVISOR_QUIETING_ENABLED, false)`; not `use…`; `.env.example` `=false`; environment catalogue (no em dash in the copy); `docs/FEATURE_FLAGS.md` 1.28.0 row, table line, section. Nothing reads it in B-4. `lint:hooks` exit 0 |
| Registrations consistent | ✅ | Pass | Descriptor (`reset`, `insights`, `user_id`, LEAF, `rows`, export excluded as activity); `businessOwnedTables.ts`; the 20260916 array; inbound-FK guard copy; `oneWriterPerStore` STORES and fixture; export 171 = 39 + 0 + 132 (`exportClassification`, baseline `count: 171`, `descriptors.invariant`) |
| `.gitattributes` line 2 byte-identical; only appended lines | ✅ | Pass | `od -c` of line 2 identical to HEAD; HEAD's 117 lines are a byte-identical prefix of the working file; ten lines appended. The six new SQL files resolve to `eol: lf` and contain 0 CR bytes |
| `console.*` in touched B-4 source | ✅ | Pass | 0 in the repository, `attention.ts`, `types.ts` |

#### Issues Found

##### Bugs (must fix before commit)
None.

##### Performance Issues
None.

##### Edge Cases / Observations (nice to fix)
1. **WR-8 wording is not quite verbatim.** The rollback file says "owners Not relevant answers"; WR-8 says "owners' Not relevant answers". Same meaning; the apostrophe is missing (perhaps on purpose, to keep a quote out of a pasted file). Low, text only. File: `supabase/SQL Scripts/20261152_advisor_quiet_state_rollback.sql`.
2. **An unparsable `run_from` excludes every reaction of that type.** In `quietPartFrom`, a row whose `run_from` does not parse gives `runFrom === null`, and every reaction of the type is skipped, so the type can never start a new spell. `run_from` is `timestamptz NOT NULL`, so the database cannot return that; and if it did, it fails open (no run counted, nothing asked, nothing hidden). Noted only.
3. **The "dashboard byte-identical with the flag off" acceptance line has nothing to compare in B-4.** No code reads the flag or passes the quiet reader yet. It should be checked in B-5's QA, where the GET first reads the flag.

#### Test Outputs / Logs
```text
B-4 suites and guards: lib/business-os/insight/learn, lib/business-os/purge, lib/business-os/data-export,
supabase/__tests__, supabase/migrations/__tests__, scripts/__tests__, lib/business-os/test-account-cleanup,
app/api/admin/test-account-cleanup, lib/admin/environment, lib/repositories/__tests__,
lib/business-os/__tests__/businessOwnedTables.test.ts, lib/utils/__tests__/featureFlags.test.ts
  Test Suites: 299 passed, 299 total
  Tests:       9420 passed, 9420 total
npm run lint:hooks: exit 0
npm run test:bos-entitlements:
  Test Suites: 384 passed, 384 total
  Tests:       10793 passed, 10793 total
G8 no-network gate (jest.gate.config.js, same 12 paths): 299 suites / 9420 tests passed;
  11 record files, 0 non-{"worker" lines
npx jest --clearCache: done; scratch record dir deleted
```

#### Final Status
- [x] All acceptance criteria that can be tested before the apply pass. Ready for commit as far as B-4 goes (owner ships Phase B together)
- [ ] Owed at deploy: ENV-B1 step 0, 20261152 pre-check, checker FAIL then all `ok`, advisors clean; ENV-B2 checker (11 rows); ENV-B3 flag absent in Vercel

### QA: B-3

**QA, 2026-12-08**
**Test mode:** full (the §9 acceptance, the 6.5 double-contact line, CR-B3-1), plus regression over the Health, learning-loop and repository suites
**Strategy used:** A and B (Jest: the evaluator through `evaluateHealth`, the route through the real `GET` with the repositories mocked and the real `underDeadline`, the repository against a fake query builder) plus a source read of the B-3 diff. One throwaway probe suite (11 cases, below) written to check the claims independently, deleted after the run. D (manual browser check) is owed: see below.
**Focus:** api, schema (metric, rule, vocabulary), security (admin gate, all-accounts read, counts only)
**Skipped:** `tsc`, build, full suite (per instruction). `MutateExecutor.ts` and `sendPortalDoor.ts` (another session): not read, not run. Localhost visual check of Admin → Health: **owed to the owner**.
**Input source:** prompt (TL brief)

#### Test Coverage
| Check | Tested? | Result | Notes |
|---|---|---|---|
| Green only when every message was checked (0, complete, exact) | ✅ | Pass | `doubleContactTile.test` and probe: complete zeros → green "All clear"; the 24 h figure alone (7 d at 0) does not rule |
| Red at 1 or more in 7 days | ✅ | Pass | Tile test (1 and many); route test: two automatic messages inside the interval → red, counted in 7 d and 24 h (6.5 line) |
| Amber at a read ceiling, never a partial count | ✅ | Pass | Main-read and lookback ceilings → amber "Too many messages to check them all; not proven clear"; figures "Not counted: too many messages", `exact: false`. Probe: `complete: false` with a non-zero count is still amber, never red. Repository returns `AdminReadCeilingError`, never the rows so far; `underDeadline` passes the error class through, so `isCeiling` sees it |
| Grey when unreadable, isolated from the other 7 tiles | ✅ | Pass | `{ ok: false }` → unavailable "Could not check just now"; a non-ceiling lookback failure too. Probe: tiles 1 to 7 deep-equal whether tile 8 is absent, unavailable, red or amber |
| "Not measured yet" before 2026-12-09, no `client_send_decisions` read (CR-B3-1) | ✅ | Pass | Route returns before `measuredIntervalFor` and both reads; route test mocks a ceiling and asserts neither repository method is called and the tile is `not_measured`. Footnote names "Counted from 2026-12-09 (UTC)." while the date is inside the 7 days |
| WR-5: no cross-account pairing (main read and lookback) | ✅ | Pass | Route tests for both paths; same-account lookback message is a double. Probe on `computeDoubleContact`: same entity and job under accounts A and B counts 0 |
| Owner repeats and `send_failed_at` rows not counted | ✅ | Pass | Route test and probe: pass then owner = owner repeat only; owner then owner = nothing; a failed send never pairs; a `duplicate_within` refusal is "prevented", never red. Probe also: exactly one interval apart is outside (strict `<`), PostgREST microsecond timestamps compare as instants |
| Tile counts across all businesses | ✅ | Pass | Route test: one double in each of two accounts = 2. The main read has no `user_id` filter (documented, pinned to the Health route by `adminReadMethods.guard`) |
| `requireAdmin` first; 401 / 403 read nothing | ✅ | Pass | Source: first statement, unchanged. Route test: 401 and 403 make no decisions-store call. `admin-authz-surface.guard` green |
| Response counts only (no ids, owner text, money) | ✅ | Pass | Route test: no account id, entity id or row id in the body. Probe: no em dash, "OK" or currency sign in any of the eight tile states. Repository and route logs carry counts and read names only |
| M-5 hashes unchanged | ✅ | Pass | The three hash constants are not in the diff; the new tile and its two metrics are excluded by name, with an exactness test |
| No `console.*`, no em dash in tile copy | ✅ | Pass | 0 `console.*` in every B-3 source and test file; 0 em dashes in the added lines and in `doubleContactTile.test.ts` |

#### Issues Found

**Bugs:** none.

**Performance:** none new. The unindexed all-accounts reads are already recorded in §16 (SA follow-up).

**Edge cases / observations (no change asked):**
1. B2-R3 says "Grey 'not measured' when the decision store is unreadable"; the build shows unavailable, "Could not check just now", as §9 and the SA review set. Both are grey states, so it reads correctly, but the requirement wording differs from the build. BA may want to align the text.
2. The CR-B3-1 route test checks that neither repository method is called. It does not also check that `measuredIntervalFor` is skipped. The source returns before that call, so this is a test gap only.

#### Test Outputs
- Scoped run: `lib/admin/health/__tests__/`, `app/api/admin/health-summary/__tests__/`, `app/admin/__tests__/health*`, `lib/business-os/learning-loop/__tests__/`, `lib/repositories/__tests__/`, `lib/admin/__tests__/admin-authz-surface.guard.test.ts`: **184 suites, 4,206 tests, all passed.**
- Throwaway probe (deleted): 11 / 11 passed.
- G8 no-network gate (`jest.gate.config.js --ci`, same paths): 184 suites, 4,206 tests passed; 11 record files, **0 non-`{"worker"` lines**.
- Jest cache cleared; scratch record dir deleted.

#### Owed
- **Localhost visual check, owner:** Admin → Health. Before 2026-12-09 00:00 UTC, expect the eighth tile "Double contact" grey "Not measured yet" with no figures. From then on: green "All clear" with four figures and the "Counted from 2026-12-09 (UTC)." footnote, or red if a double exists.

#### Final Status
- [x] All acceptance criteria pass; ready for commit (after the owner's localhost look)
- [ ] Issues found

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
| 2026-12-09 | QA: Finalize (passed) | Owner UI round, failed-press 500 and toast (OB-13), the 36 labels (0 mismatches against the approved table, en / he / es; no em dash), hook tests, 20261154 text test (28) and checker read, docs. 413 suites, 8,950 tests green; lint:hooks clean; no-network gate 0 refusals. No bugs; two Low doc edge cases (stale "awaits owner approval" on F.1; two same-day history rows). Manual browser check owed after ship |
| 2026-12-09 | SA Code Review: Finalize fixes (Dev) | CR-F-1: 20261154 indexes reshaped, no predicate on `decision` (window `(created_at, id)` not partial; lookback `WHERE send_failed_at IS NULL`), with header, post-condition, pre-check (6 gates, 2 info), checker, text test (28) and docs. CR-F-2: ENV-B6 added to §13. Lows: guard describe renamed, stale-comment note corrected, §5 test line split. Ruling 2 / OB-13: failed-press error toast with `insights.action.failed` (the approved `setup.clock.failed` wording); render test. Suggestions: question refocus after a saved answer; hover cue on the four outlined secondaries via border classes. Labels approved by the owner (OB-12) |
| 2026-12-09 | SA code review: Finalize (Fix Required, CR-F-1 and CR-F-2) | Ruling 1: no 20261154 index predicate may name `decision` (generic plans, SA-B1-1). The window index becomes non-partial `(created_at, id)`; `(decision, created_at, id)` was rejected because an IN over three values loses the order. The lookback becomes `(job_id, entity_id, created_at) WHERE send_failed_at IS NULL`. Ruling 2: the 500 on a failed press is accepted; whether to show a message is the owner's call (`insights.action.failed` with the existing wording, or leave it silent). Ruling 3: no UI regression (focus, RTL, dark mode). CR-F-2: add ENV-B6 for the apply. 244 suites, 5,270 tests green. UI, route and labels approved for QA; the migration is held until CR-F-1 is done |
| 2026-12-09 | Finalize round (Dev): Phase B complete | Owner UI round 2026-12-09 recorded. WR-12 closed: 36 static labels (26 detectors, 10 stories) in en / he / es, awaiting owner approval; `quietType.test` asserts full coverage. Migration 20261154 (two partial indexes for the Double contact tile's all-accounts reads) with pre-check, checker, rollback, text test, `.gitattributes` lines; not applied. SA B-5 ruling 1: a failed Dismiss / Not now / Got it write answers 500 (details only in development), flag on or off, logged once. Test gaps closed: `useInsights` hook tests, QuietQuestion RTL and layout, LiveDashboard empty-carousel guard, undo route development details, QuietHiddenList reason keyed on `state`. ENV-B4 set by the owner in Vercel production on 2026-12-09, verification pending the next production deploy. Docs: requirement status, `BUSINESS_OS_INSIGHTS_MODULE.md`, `feature_flags.md`. 246 suites, 5,298 tests green; lint:hooks clean |
| 2026-12-09 | QA: B-6 (passed) | Fixtures and unit tests only (WR-7), with no preview and no database. Undo route order holds: 401, then 400 (8 shapes plus a body that is not JSON), then 500 with `details` only in development (checked by a scratch test for both paths), then 404 with no write (including another owner's type), then already shown 200 `{ changed: false }` with no audit, then happy 200 `{ changed: true }` with one non-blocking audit. The undo never reads the flag. Flag off: GET unchanged and nothing renders. Fallback titles come from one user-scoped `id, title` read and fail open. Label order verified; WR-9 checked (50 detectors, 10 stories, bad id fails); CR-B6-2 verified (unreachable types never start a spell). Real `learnQuiet` needs three new passes after Show again. Footer one / other, both row kinds, business-clock date, OB-11 failure line exact. Copy 27 / 27 exact with no dash. The hook reloads after a 404 (scratch test). `quietGet` uses the real title path. 192 suites / 2,312 tests, `lint:hooks` clean, G8 gate 0 non-worker lines. No bugs; five low edge cases. Manual localhost check owed after ship |
| 2026-12-09 | SA code review: B-6 (approved for QA; CR-B6-2 Low before ship; CR-B6-1 to the owner) | Undo route order, Zod, error format and Pino hold; every statement is user-scoped, another owner's type gives 404 with no write; already shown is a 200 no-op with no second audit; the undo never reads the flag (W-Q10); flag off renders nothing and the GET is unchanged; label order, WR-9 walk and the 5.3 copy verified. The seven Dev differences are approved. CR-B6-1: "Nothing was hidden" on a failed Show again is literally true but reads as the opposite of the state (the type stays hidden), so the owner decides whether to keep or reword `insights.quiet.error` (it is used only by Show again since OB-10). CR-B6-2: refuse a spell at the press for a stored type outside `QUIET_TYPE_PATTERN`, so a hideable type is always undoable |
| 2026-12-09 | QA: B-5 (passed) | Fixtures and unit tests only (WR-7), with no preview and no database. Flag absent: GET unchanged apart from `quiet: { enabled: false, types: [] }`, press reads and writes nothing, answer 409 `quieting_off`. Flag on: the third press starts the spell with `run_from` = `runEndsAt` (WR-2); the question is asked once with two answers; both done lines; close sends nothing; a failed answer shows `answerError` (OB-10). Carousel, stories and My Day are filtered (in memory, query unchanged); Needs-you and held are untouched. Tenant 404 with no write; answer status order; audit non-blocking, ids, type and answer only; copy 24 / 24 exact in en / he / es with no dash; RTL by `direction`; detect, briefing and chat never read quiet state. 185 suites / 2,204 tests, B-5 suites 97, `lint:hooks` clean, G8 gate 0 non-worker lines. No bugs; four low edge cases. Manual localhost check owed. B-6 edited `route.ts` during the pass (not covered) |
| 2026-12-09 | SA code review: B-5 (approved for QA, CR-B5-1 first) | Flag off: unchanged apart from `quiet: { enabled: false, types: [] }`, which is ruled acceptable (§11 specifies it, nothing renders it). Tenant isolation (type and id only from `findById(insightId, user.id)`), the third-press logic against `learnQuiet` and WR-2, the answer order, Zod, error format and Pino, display-only (guards, filter before projections, My Day in memory per WR-4), OB-1, copy exactly as in 5.3, and non-blocking audit all confirmed. 32 + 2 suites green, `lint:hooks` clean. CR-B5-1 (Low): the `events.ts` comment says entity `insight`, but the code writes `settings`. CR-B5-2 (owner): the approved error line "Nothing was hidden" is untrue on the answer path, because the spell is already stored as unanswered. All eight of the Dev's differences approved |
| 2026-12-09 | QA: B-4 (passed) | 20261152 (order guard, one owner SELECT policy with `(select auth.uid())`, revokes, post-condition, no function, trigger, definer phrase or `into`; checker rows 1 to 16 FAIL before the apply, by reading); WR-8 rollback; 20261153 = 20261148 + step A row, tenancy row and two G-18 rows, stamp `49ea0b3534cde1b2`; repository WR-1 shapes and `user_id` on every statement, no delete; `learnQuiet` WR-2 and WR-3 (no default reader, chat folders guarded); flag off and documented; registrations 171 = 39 + 132; `.gitattributes` line 2 byte-identical, append only. 299 suites / 9,420 tests, `test:bos-entitlements` 384 / 10,793, `lint:hooks` clean, G8 gate 0 non-worker lines. No bugs; three observations (WR-8 apostrophe, unparsable `run_from` fails open, byte-identical dashboard check moves to B-5) |
| 2026-12-08 | SA code review: B-4 (approved for QA with conditions, CR-B4-1 Medium, CR-B4-2 and CR-B4-3 Low) | 20261152 (order guard, guarded DDL, RLS owner SELECT only, revokes, post-condition, no definer surface, pre-check, checker FAILs before apply, WR-8 rollback) and the generated 20261153 (chained on 20261148, stamp `49ea0b3534cde1b2`) approved; WR-1, WR-2 and WR-3 built as ruled; tenant isolation holds. CR-B4-1: apply 20261152 only in the same sitting as merge, Ready and 20261153 (the cleanup paths, incl. self-service account deletion, fail closed in between), after a read-only step 0 proving the 20261148 stamp live (ENV-5 / ENV-7 unrecorded). CR-B4-2: policy `(select auth.uid()) = user_id` so the advisor probe can pass. CR-B4-3: `quietIsDisplayOnly` covers the chat folders directly. Rulings: the dev's seven points (all approved; point 6: answer responds `{ state }` only, §2.2 to be amended); the 20260916 edit is text-only and never re-applied. `test:bos-entitlements` 384 suites green |
| 2026-12-08 | B-4 implemented (Dev) | `advisor_quiet_state` migration 20261152 with pre-check, checker (all 16 gates FAIL before the apply) and WR-8 rollback; generated cleanup 20261153 (stamp `49ea0b3534cde1b2`) with its pre-check and checker; `AdvisorQuietStateRepository` (WR-1 call shapes); the `quiet` part and `learnQuiet` in `attention.ts` (WR-2 `runEndsAt`, WR-3 no default reader); `quietIsDisplayOnly.guard`; one-reader rule 7; `isAdvisorQuietingEnabled()` (off); the five registrations. Nothing applied. See §15a |
| 2026-12-08 | QA: B-3 (passed) | Green / red / amber at the ceiling (never a partial count) / unavailable, isolated from the other seven tiles; CR-B3-1 confirmed (no `client_send_decisions` read before 2026-12-09, "Not measured yet"); WR-5 holds in the main read and the lookback; owner repeats and failed sends not counted; `requireAdmin` first; counts only; M-5 hashes unchanged; 0 `console.*`, no em dash. 184 suites / 4,206 tests green; G8 gate 0 non-worker lines. No bugs; two observations (B2-R3 says "not measured" where the build shows unavailable; CR-B3-1 test does not check that `measuredIntervalFor` is skipped). Owner's localhost look at Admin → Health owed |
| 2026-12-08 | SA code review: B-3 (approved for QA, CR-B3-1 Low) | Also the C-11 review of the new metric. Approved: WR-5 keying including the all-accounts lookback, ceiling → amber (C-18), unreadable → unavailable without touching other tiles, counted-since edge, `requireAdmin` first and unchanged, counts only, all-accounts read pinned to the health route, `rangeCap` green. CR-B3-1: skip the reads while counted-since is at or after the window end, so the tile cannot turn amber before it can count. Rulings: own amber wording approved; not measured until 2026-12-09 approved; M-5 pin exclusion approved over re-recording; about 10 s worst case acceptable, no total budget yet. Follow-up: an index for both all-accounts reads, when the timings warrant it |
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
