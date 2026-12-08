/**
 * Reactions move the advisor ranking a little, only through the existing
 * preference term, and never Needs-you (Learning Loop Phase A, slice 6:
 * A1-R13; SA rulings R-6, OQ-9; slice 1 D-3 as ruled, carried to task 6.7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULES PINNED HERE
 *
 *   - Type X dismissed three times ranks below type Y approved three times
 *     when the base scores are equal, through the real path: rows ->
 *     `learnAttention` -> `ownerHistoryFromLearned` -> `prioritize`.
 *   - Reactions in the D-1 vocabulary map onto the existing rates: approved
 *     and edited engage, dismissed dismisses, ignored and expired weigh as
 *     "left". Fewer than `MIN_REACTIONS_FOR_A_TYPE` (3) move nothing.
 *   - The floor does not touch the legacy disposition term (D-3 as ruled), so
 *     every slice 1 ranking stands.
 *   - The whole move stays under one severity band (7.5 points), figures are
 *     unchanged, and Needs-you reactions reach no advisor score and no
 *     Needs-you ordering (R-6 scope).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { InsightPrioritizer, MIN_REACTIONS_FOR_A_TYPE, ownerHistoryFromLearned } from '../InsightPrioritizer';
import { learnAttention } from '../../learn/attention';
import type { DetectionResult } from '../../detectors/types';
import type { LearnedFace } from '../../learn/types';
import type { OwnerReactionRow } from '@/lib/repositories/types';

const USER = '08456106-aa50-4810-b12c-7ca84102da31';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const DETECTED = new Date(Date.now() - 2 * 60 * 60 * 1000);

/** Answers every read with nothing, so only the scoring is under test. */
function quietClient() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: [], error: null }),
      };
      for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit', 'range', 'maybeSingle']) {
        chain[m] = () => chain;
      }
      return chain;
    },
  };
}

/** Two findings identical in everything but their detector: equal base scores. */
const detection = (detectorId: string): DetectionResult =>
  ({
    detectorId,
    category: 'cash_flow',
    severity: 'high',
    detectedAt: DETECTED,
    affectedCount: 4,
    currentValue: 1450,
    estimatedImpactUsd: 600,
    cooldownHours: 24,
  }) as unknown as DetectionResult;

let tick = 0;
function row(detector_id: string, over: Partial<OwnerReactionRow>): OwnerReactionRow {
  tick += 1;
  return { detector_id, action: null, created_at: new Date(NOW.getTime() - tick * 1000).toISOString(), ...over };
}
const times = (n: number, make: () => OwnerReactionRow) => Array.from({ length: n }, make);

async function faceOf(rows: OwnerReactionRow[]): Promise<LearnedFace> {
  const attention = await learnAttention({} as never, 'u1', NOW, {
    reactions: { listSince: async () => ({ data: rows, error: null }) },
    measurements: { verdictCountsSince: async () => new Map() },
  });
  return { attention, onboarding: undefined } as unknown as LearnedFace;
}

function prioritize(detections: DetectionResult[], learned?: LearnedFace) {
  return new InsightPrioritizer(quietClient() as never).prioritize(USER, detections, undefined, learned);
}

function preference(detectorId: string, learned?: LearnedFace): number {
  const prioritizer = new InsightPrioritizer({} as never);
  return (
    prioritizer as unknown as {
      calculatePreferenceScore: (id: string, h: ReturnType<typeof ownerHistoryFromLearned>) => number;
    }
  ).calculatePreferenceScore(detectorId, ownerHistoryFromLearned(learned, null));
}

beforeEach(() => {
  tick = 0;
});

describe('X dismissed three times ranks below Y approved three times (A1-R13 acceptance)', () => {
  it('through the legacy advisor rows, read in the D-1 vocabulary', async () => {
    const learned = await faceOf([
      ...times(3, () => row('x_detector', { action: 'dismissed' })),
      ...times(3, () => row('y_detector', { action: 'acted' })),
    ]);

    const ranked = await prioritize([detection('x_detector'), detection('y_detector')], learned);

    expect(ranked.map(r => r.detection.detectorId)).toEqual(['y_detector', 'x_detector']);
    /*
     * Inside the existing 10-point term, clamped to [0.2, 1]: each card moves
     * at most -3 / +5 points from neutral, under one severity band (OQ-9).
     */
    for (const r of ranked) {
      expect(r.breakdown.preferenceScore).toBeGreaterThanOrEqual(2);
      expect(r.breakdown.preferenceScore).toBeLessThanOrEqual(10);
      expect(Math.abs(r.breakdown.preferenceScore - 5)).toBeLessThan(7.5);
    }
  });

  it('through reactions recorded in the D-1 vocabulary on advisor rows', async () => {
    const learned = await faceOf([
      ...times(3, () => row('x_detector', { reaction: 'dismissed', surface: 'advisor' })),
      ...times(3, () => row('y_detector', { reaction: 'approved', surface: 'advisor' })),
    ]);

    const ranked = await prioritize([detection('x_detector'), detection('y_detector')], learned);

    expect(ranked.map(r => r.detection.detectorId)).toEqual(['y_detector', 'x_detector']);
    /*
     * Inside the existing 10-point term, clamped to [0.2, 1]: each card moves
     * at most -3 / +5 points from neutral, under one severity band (OQ-9).
     */
    for (const r of ranked) {
      expect(r.breakdown.preferenceScore).toBeGreaterThanOrEqual(2);
      expect(r.breakdown.preferenceScore).toBeLessThanOrEqual(10);
      expect(Math.abs(r.breakdown.preferenceScore - 5)).toBeLessThan(7.5);
    }
  });

  it('ignored and expired weigh as "left": below neutral, above dismissed', async () => {
    const learned = await faceOf([
      ...times(3, () => row('left_detector', { reaction: 'expired', surface: 'advisor' })),
      ...times(3, () => row('dismissed_detector', { reaction: 'dismissed', surface: 'advisor' })),
    ]);

    expect(preference('left_detector', learned)).toBeLessThan(0.5);
    expect(preference('left_detector', learned)).toBeGreaterThan(preference('dismissed_detector', learned));
  });

  it('edited counts as engaged, like approved', async () => {
    const learned = await faceOf([
      ...times(3, () => row('edited_detector', { reaction: 'edited', surface: 'advisor' })),
      ...times(3, () => row('approved_detector', { reaction: 'approved', surface: 'advisor' })),
    ]);

    expect(preference('edited_detector', learned)).toBe(preference('approved_detector', learned));
    expect(preference('edited_detector', learned)).toBeGreaterThan(0.5);
  });
});

describe('no effect below three reactions for a type (R-6; slice 1 D-3, task 6.7)', () => {
  it('is three', () => {
    expect(MIN_REACTIONS_FOR_A_TYPE).toBe(3);
  });

  it('two reactions move nothing; the third does', async () => {
    const two = await faceOf(times(2, () => row('d1', { reaction: 'dismissed', surface: 'advisor' })));
    tick = 0;
    const three = await faceOf(times(3, () => row('d1', { reaction: 'dismissed', surface: 'advisor' })));

    expect(preference('d1', two)).toBe(0.5);
    expect(preference('d1', three)).toBeLessThan(0.5);
  });

  it('the floor never gates the legacy disposition term, so slice 1 rankings stand', async () => {
    /* Two legacy dismissals have always counted; they still do. */
    const legacy = await faceOf(times(2, () => row('d1', { action: 'dismissed' })));
    expect(preference('d1', legacy)).toBeLessThan(0.5);
  });

  it('new reactions join the legacy counts once they are a pattern, inside the same clamp', async () => {
    const learned = await faceOf([
      ...times(3, () => row('d1', { reaction: 'dismissed', surface: 'advisor' })),
      ...times(9, () => row('d1', { action: 'dismissed' })),
    ]);
    expect(preference('d1', learned)).toBeGreaterThanOrEqual(0.2);
  });
});

describe('R-6 scope: advisor cards only, figures unchanged', () => {
  it('Needs-you reactions reach no advisor score', async () => {
    const withNeedsYou = await faceOf([
      ...times(5, () => ({ ...row('', {}), detector_id: null, reaction: 'dismissed', recommendation_type: 'quote_first_send:send_quote', gap_id: 'quote_unsent', surface: 'needs_you' }) as OwnerReactionRow),
      ...times(3, () => row('d1', { action: 'acted' })),
    ]);
    tick = 0;
    const without = await faceOf(times(3, () => row('d1', { action: 'acted' })));

    const ranked = await prioritize([detection('d1'), detection('d2')], withNeedsYou);
    const baseline = await prioritize([detection('d1'), detection('d2')], without);

    expect(ranked.map(r => [r.detection.detectorId, r.score])).toEqual(baseline.map(r => [r.detection.detectorId, r.score]));
  });

  it('only the preference term moves; the finding itself is never rewritten', async () => {
    const detections = [detection('d1')];
    const before = JSON.parse(JSON.stringify(detections));

    const plain = await prioritize(detections);
    const learned = await prioritize(
      detections,
      await faceOf(times(3, () => row('d1', { reaction: 'approved', surface: 'advisor' })))
    );

    expect(JSON.parse(JSON.stringify(detections))).toEqual(before);
    const { preferenceScore: p0, ...rest0 } = plain[0].breakdown;
    const { preferenceScore: p1, ...rest1 } = learned[0].breakdown;
    expect(rest1).toEqual(rest0);
    expect(p1).toBeGreaterThan(p0);
  });

  it('Needs-you is never ordered or hidden by reaction stats: nothing on that path reads them', () => {
    const read = (file: string) =>
      fs
        .readFileSync(path.join(process.cwd(), file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
    for (const file of [
      'app/api/business-os/gaps/route.ts',
      'lib/business-os/gaps/findGaps.ts',
      'lib/business-os/gaps/mostUrgent.ts',
      'lib/business-os/gaps/needsYouPresenter.ts',
      'components/business-os/insight/NeedsYouCard.tsx',
    ]) {
      const src = read(file);
      expect([file, /learnAttention|byType|negativeRun|cleanApprovedRun|listSince\(/.test(src)]).toEqual([file, false]);
    }
    /* Its one reaction read is the "Not now" filter, which hides a row for a day and ranks nothing. */
    expect(read('app/api/business-os/gaps/route.ts')).toMatch(/listActiveHides\(/);
  });
});
