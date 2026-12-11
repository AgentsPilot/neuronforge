/**
 * The admin Businesses drawer re-declares the learning loop route's week
 * figures in `app/admin/users/types.ts` (its source guard forbids
 * `@/lib/business-os` imports; SA CR-B2-3). These type-level assertions stop
 * the copy drifting from `weeklyMeasures.ts` and `weekRange.ts` (learning loop
 * Phase B, B-2; the `adminCreditPosition.wireTypes` precedent).
 *
 * ── What enforces them is `npm run typecheck:bos-llm`, NOT Jest ──────────
 * This file is listed in that gate's SCOPED_DIRS, so a drift fails there with
 * `TS2344`. Jest transpiles without type diagnostics in this repo, so the
 * runtime body is deliberately trivial.
 */

import type { LearningLoopPayload, LearningLoopWeek, LearningLoopWeekMeasures } from '@/app/admin/users/types';
import type { MEASURE_COUNTED_SINCE } from '../countedSince';
import type { ResolvedWeeks, WeekBlock } from '../weekRange';
import type { WeekMeasures } from '../weeklyMeasures';

/** Fails to compile if `Actual` is not assignable to `Expected`. */
type Satisfies<Expected, Actual extends Expected> = Actual;

/** Everything the server computes, the drawer can hold. */
type ServerMeasuresSatisfyClient = Satisfies<LearningLoopWeekMeasures, WeekMeasures>;
/** And the other way: a drawer field the server never sends would be dead UI. */
type ClientMeasuresSatisfyServer = Satisfies<WeekMeasures, LearningLoopWeekMeasures>;

/** One week as the route sends it: the week block plus its figures (`route.ts` `weekFigures`). */
type ServerWeek = WeekBlock & { measures: WeekMeasures };
type ServerWeekSatisfiesClient = Satisfies<LearningLoopWeek, ServerWeek>;
type ClientWeekSatisfiesServer = Satisfies<ServerWeek, LearningLoopWeek>;

/*
 * QA Low: the top-level `range` and `measures`. The route builds them inline
 * (no named server type), so they are pinned against their sources: the range
 * mode against `ResolvedWeeks`, and each measure's counted-since against
 * `MEASURE_COUNTED_SINCE`. Counted-since is pinned server-to-client only: the
 * server's dates are literal types, which the drawer rightly holds as
 * `string | null`.
 */
type ClientRange = LearningLoopPayload['range'];
type ServerModeSatisfiesClient = Satisfies<ClientRange['mode'], ResolvedWeeks['mode']>;
type ClientModeSatisfiesServer = Satisfies<ResolvedWeeks['mode'], ClientRange['mode']>;
type ServerBoundsSatisfyClient = Satisfies<Pick<ClientRange, 'since' | 'until'>, Pick<ResolvedWeeks, 'since' | 'until'>>;

type ClientMeasures = LearningLoopPayload['measures'];
type Since = typeof MEASURE_COUNTED_SINCE;
/** The route's `measures`, as built in `route.ts`: a status and each measure's own date. */
type ServerMeasures = {
  [K in keyof Since]: { status: 'ok' | 'error'; countedSince: Since[K] };
} & { leadAlertReach: { archiveCutoff: string | null } };
type ServerTopMeasuresSatisfyClient = Satisfies<ClientMeasures, ServerMeasures>;
/** Same keys both ways: a measure added on one side only fails here. */
type SameMeasureKeys = Satisfies<keyof ClientMeasures, keyof Since> & Satisfies<keyof Since, keyof ClientMeasures>;

describe('the drawer copy of the top-level range and measures matches their sources', () => {
  it('compiles (checked by typecheck:bos-llm)', () => {
    const checks: Array<
      | ServerModeSatisfiesClient
      | ClientModeSatisfiesServer
      | ServerBoundsSatisfyClient
      | ServerTopMeasuresSatisfyClient
      | SameMeasureKeys
      | null
    > = [null, null, null, null, null];
    expect(checks).toEqual([null, null, null, null, null]);
  });
});

describe('the drawer copy of the learning loop week figures matches the server types', () => {
  it('is assignable in both directions (checked by typecheck:bos-llm)', () => {
    const checks: Array<
      ServerMeasuresSatisfyClient | ClientMeasuresSatisfyServer | ServerWeekSatisfiesClient | ClientWeekSatisfiesServer | null
    > = [null, null, null, null];
    expect(checks).toEqual([null, null, null, null]);
  });
});
