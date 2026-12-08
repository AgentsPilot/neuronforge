/**
 * What her followed advice did moves the ranking a little, and only through the
 * existing preference term (learning loop Phase A, slice 1: A0-R1, A0-R2,
 * A0-R3, A0-R14, A0-R15, R-6).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULES PINNED HERE
 *
 *   - Each `improved` +0.05, capped at +0.15. Each `worsened` or `unchanged`
 *     -0.05, capped at -0.10. `unmeasurable` nothing. Inside the existing clamp
 *     [0.2, 1] of a 10-point term, so the whole learned signal stays under one
 *     severity band (7.5 points).
 *   - The prioritizer reads history, outcomes and concerns ONLY from the LEARN
 *     face it is given. No face, or an unreadable `attention`, is neutral.
 *   - Card figures do not change: ranking reorders, it never rewrites.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { InsightPrioritizer, ownerHistoryFromLearned } from '../InsightPrioritizer';
import { STATED_LIFT } from '../whatSheCaresAbout';
import type { DetectionResult } from '../../detectors/types';
import type { AttentionPart, DetectorOutcomes, LearnedFace, OnboardingPart } from '../../learn/types';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const USER = '08456106-aa50-4810-b12c-7ca84102da31';

/** Answers every read with nothing, so only the scoring is under test. */
function quietClient() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          resolve({ data: [], error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit', 'range', 'maybeSingle']) {
        chain[m] = () => chain;
      }
      return chain;
    },
  };
}

/* One fixed instant, so the recency term is identical across compared runs. */
const DETECTED = new Date(Date.now() - 2 * 60 * 60 * 1000);

const detection = (detectorId: string, category = 'cash_flow', severity = 'high'): DetectionResult =>
  ({
    detectorId,
    category,
    severity,
    detectedAt: DETECTED,
    affectedCount: 4,
    currentValue: 1450,
    estimatedImpactUsd: 600,
    cooldownHours: 24,
  }) as unknown as DetectionResult;

const outcome = (detectorId: string, over: Partial<DetectorOutcomes>): DetectorOutcomes => ({
  detectorId,
  improved: 0,
  worsened: 0,
  unchanged: 0,
  unmeasurable: 0,
  ...over,
});

const NO_ONBOARDING: OnboardingPart = {
  read: { state: 'not_built', onUnknown: 'assume_absent' },
  painPoints: null,
  goals: null,
  revenueTier: null,
  stated: null,
};

/** A LEARN face with only the two parts the prioritizer reads. */
function face(
  attention: Partial<AttentionPart> = {},
  onboarding: OnboardingPart = NO_ONBOARDING
): LearnedFace {
  return {
    attention: {
      read: { state: 'ok', onUnknown: 'refuse' },
      byDetector: [],
      everShown: 0,
      outcomes: [],
      ...attention,
    },
    onboarding,
  } as unknown as LearnedFace;
}

function prioritize(detections: DetectionResult[], learned?: LearnedFace) {
  return new InsightPrioritizer(quietClient() as never).prioritize(USER, detections, undefined, learned);
}

/** The private preference term, reached the way the existing suites reach it. */
function preference(detectorId: string, learned?: LearnedFace): number {
  const prioritizer = new InsightPrioritizer({} as never);
  return (
    prioritizer as unknown as {
      calculatePreferenceScore: (id: string, h: ReturnType<typeof ownerHistoryFromLearned>) => number;
    }
  ).calculatePreferenceScore(detectorId, ownerHistoryFromLearned(learned, null));
}

describe('outcome verdicts order identical findings', () => {
  it('repeated improved ranks above repeated worsened', async () => {
    const learned = face({
      outcomes: [outcome('d_improved', { improved: 3 }), outcome('d_worsened', { worsened: 3 })],
    });

    const ranked = await prioritize([detection('d_worsened'), detection('d_improved')], learned);

    expect(ranked.map(r => r.detection.detectorId)).toEqual(['d_improved', 'd_worsened']);
  });

  it('repeated improved ranks above repeated unchanged', async () => {
    const learned = face({
      outcomes: [outcome('d_improved', { improved: 2 }), outcome('d_unchanged', { unchanged: 2 })],
    });

    const ranked = await prioritize([detection('d_unchanged'), detection('d_improved')], learned);

    expect(ranked[0].detection.detectorId).toBe('d_improved');
  });

  it('all-unmeasurable ranks exactly as no verdicts', () => {
    const unmeasurable = face({ outcomes: [outcome('d1', { unmeasurable: 5 })] });
    const none = face({ outcomes: [] });

    expect(preference('d1', unmeasurable)).toBe(preference('d1', none));
    expect(preference('d1', unmeasurable)).toBe(0.5);
  });

  it('moves 0.05 per verdict, capped at +0.15 and -0.10', () => {
    expect(preference('d1', face({ outcomes: [outcome('d1', { improved: 1 })] }))).toBeCloseTo(0.55, 10);
    expect(preference('d1', face({ outcomes: [outcome('d1', { improved: 3 })] }))).toBeCloseTo(0.65, 10);
    expect(preference('d1', face({ outcomes: [outcome('d1', { improved: 9 })] }))).toBeCloseTo(0.65, 10);
    expect(preference('d1', face({ outcomes: [outcome('d1', { worsened: 1 })] }))).toBeCloseTo(0.45, 10);
    expect(
      preference('d1', face({ outcomes: [outcome('d1', { worsened: 4, unchanged: 4 })] }))
    ).toBeCloseTo(0.4, 10);
  });

  it('stays inside the existing clamp', () => {
    /* A detector she always acted on, whose advice always worked: still at most 1. */
    const best = face({
      byDetector: [
        { detectorId: 'd1', viewed: 5, acted: 5, dismissed: 0, snoozed: 0, automated: 5, seenAndLeft: 0 },
      ],
      outcomes: [outcome('d1', { improved: 9 })],
    });
    /* One she always dismissed, whose advice always failed: still at least 0.2. */
    const worst = face({
      byDetector: [
        { detectorId: 'd1', viewed: 9, acted: 0, dismissed: 9, snoozed: 0, automated: 0, seenAndLeft: 0 },
      ],
      outcomes: [outcome('d1', { worsened: 9 })],
    });

    expect(preference('d1', best)).toBeLessThanOrEqual(1);
    expect(preference('d1', worst)).toBeGreaterThanOrEqual(0.2);
  });

  it('cannot move a score by a severity band on outcomes alone', async () => {
    /* One band is 7.5 points (0.25 x 30). The outcome term spans at most 2.5. */
    const learned = face({
      outcomes: [outcome('d_up', { improved: 9 }), outcome('d_down', { worsened: 9 })],
    });

    const ranked = await prioritize([detection('d_up'), detection('d_down')], learned);
    const gap = ranked[0].score - ranked[1].score;

    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(7.5);
  });

  it('applies an outcome even when the action itself fell outside the reaction window', () => {
    /* Measured 30 or 90 days after the action, so the verdict can be inside 90 days and the click not. */
    expect(
      preference('d1', face({ byDetector: [], outcomes: [outcome('d1', { improved: 2 })] }))
    ).toBeCloseTo(0.6, 10);
  });
});

describe('unknown is neutral, never negative (A0-R3)', () => {
  const leftAlone = {
    detectorId: 'd1',
    viewed: 12,
    acted: 0,
    dismissed: 0,
    snoozed: 0,
    automated: 0,
    seenAndLeft: 12,
  };

  it('no LEARN face at all scores neutral', () => {
    expect(preference('d1', undefined)).toBe(0.5);
  });

  it('an unreadable attention part scores neutral, not like a card she left', () => {
    const unreadable = face({
      read: { state: 'unreadable', onUnknown: 'refuse', reason: 'owner_insight_history unreadable' },
      /* Even if a broken part somehow carried rows, they must not be used. */
      byDetector: [leftAlone],
      outcomes: [outcome('d1', { worsened: 3 })],
    });
    const readable = face({ byDetector: [leftAlone] });

    expect(preference('d1', unreadable)).toBe(0.5);
    expect(preference('d1', readable)).toBeLessThan(0.5);
  });

  it('unreadable outcomes (null) apply no outcome term', () => {
    expect(preference('d1', face({ outcomes: null }))).toBe(0.5);
  });

  it('the whole ranking is identical with no face and with an unreadable one', async () => {
    const detections = [detection('a'), detection('b', 'retention'), detection('c', 'sales', 'medium')];
    const none = await prioritize(detections);
    const unreadable = await prioritize(
      detections,
      face({ read: { state: 'unreadable', onUnknown: 'refuse' }, byDetector: null, outcomes: null })
    );

    expect(unreadable.map(r => [r.detection.detectorId, r.score])).toEqual(
      none.map(r => [r.detection.detectorId, r.score])
    );
  });
});

describe('ranking never rewrites a card', () => {
  it('figures are unchanged, and only the preference term moves', async () => {
    const detections = [detection('d1')];
    const before = JSON.parse(JSON.stringify(detections));

    const plain = await prioritize(detections);
    const learned = await prioritize(
      detections,
      face({ outcomes: [outcome('d1', { improved: 3 })] })
    );

    expect(JSON.parse(JSON.stringify(detections))).toEqual(before);
    expect(learned[0].detection).toBe(plain[0].detection);

    const { preferenceScore: p0, ...rest0 } = plain[0].breakdown;
    const { preferenceScore: p1, ...rest1 } = learned[0].breakdown;
    expect(rest1).toEqual(rest0);
    expect(p1).toBeGreaterThan(p0);
  });
});

describe('concerns come from learned.onboarding only (A0-R2)', () => {
  it('her stated priority lifts its category through the face', async () => {
    const stated: OnboardingPart = { ...NO_ONBOARDING, read: { state: 'ok', onUnknown: 'assume_absent' }, stated: ['get_paid_faster'] };

    const [without] = await prioritize([detection('d1', 'cash_flow')], face());
    const [withStated] = await prioritize([detection('d1', 'cash_flow')], face({}, stated));

    expect(withStated.score).toBeCloseTo(without.score * STATED_LIFT, 5);
  });

  it('no face means no lift, which buries nothing', async () => {
    const [none] = await prioritize([detection('d1', 'cash_flow')]);
    const [empty] = await prioritize([detection('d1', 'cash_flow')], face());

    expect(none.score).toBeCloseTo(empty.score, 5);
  });
});
