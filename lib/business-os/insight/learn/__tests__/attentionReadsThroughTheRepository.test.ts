/**
 * `learnAttention`, the one interpreter of the owner's history (learning loop
 * Phase A, slice 1: A0-R3, A0-R4, A0-R5, A0-R14).
 *
 * Readers are injected, so these tests pin the INTERPRETATION and the failure
 * direction without a database:
 *   - a failed read is one `error` line and `unreadable`, never "no history";
 *   - the window is 90 days of time, handed to the repository as a date;
 *   - a snooze is a dismissal with the sub-reason `snoozed`, counted once;
 *   - outcome verdicts are carried, and their failure costs only themselves.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { ATTENTION_WINDOW_DAYS, learnAttention, type AttentionReaders } from '../attention';
import type { OwnerReactionRow } from '@/lib/repositories/types';
import type { VerdictCounts } from '../../outcome/MeasurementRepository';

const USER = 'u1';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const row = (detector_id: string | null, action: string): OwnerReactionRow => ({
  detector_id,
  action,
  created_at: '2026-11-20T00:00:00.000Z',
});

function readers(
  history: { data: OwnerReactionRow[] | null; error: Error | null },
  verdicts: Map<string, VerdictCounts> | null | Error = new Map()
) {
  const listSince = jest.fn(async () => history);
  const verdictCountsSince = jest.fn(async () => {
    if (verdicts instanceof Error) throw verdicts;
    return verdicts;
  });
  const injected: AttentionReaders = {
    reactions: { listSince },
    measurements: { verdictCountsSince },
  };
  return { injected, listSince, verdictCountsSince };
}

beforeEach(() => {
  mockLogger.error.mockClear();
  mockLogger.warn.mockClear();
});

describe('a failed read is unknown, never empty', () => {
  it('logs exactly one error line and returns unreadable', async () => {
    const boom = new Error('boom');
    const { injected } = readers({ data: null, error: boom });

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.read.state).toBe('unreadable');
    expect(part.read.onUnknown).toBe('refuse');
    expect(part.byDetector).toBeNull();
    expect(part.everShown).toBeNull();
    expect(part.outcomes).toBeNull();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockLogger.error.mock.calls[0][0]).toMatchObject({ err: boom, userId: USER });
    /* `error`, not `warn` any more. */
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it('reads an empty window as ok with nothing in it, which is a different fact', async () => {
    const { injected } = readers({ data: [], error: null });

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.read.state).toBe('ok');
    expect(part.byDetector).toEqual([]);
    expect(part.everShown).toBe(0);
  });
});

describe('the window is 90 days of time', () => {
  it('asks the repository for rows since now minus 90 days', async () => {
    const { injected, listSince, verdictCountsSince } = readers({ data: [], error: null });

    await learnAttention({} as never, USER, NOW, injected);

    const expected = new Date(NOW.getTime() - 90 * 86_400_000);
    expect(ATTENTION_WINDOW_DAYS).toBe(90);
    expect(listSince).toHaveBeenCalledWith(USER, expected);
    /* Outcomes share the window, so the two halves describe the same span. */
    expect(verdictCountsSince).toHaveBeenCalledWith(USER, expected);
  });
});

describe('one snooze rule', () => {
  it('counts a snooze as a dismissal with the sub-reason snoozed, once', async () => {
    const { injected } = readers({
      data: [
        row('d1', 'viewed'),
        row('d1', 'viewed'),
        row('d1', 'viewed'),
        row('d1', 'snoozed'),
        row('d1', 'dismissed'),
      ],
      error: null,
    });

    const part = await learnAttention({} as never, USER, NOW, injected);
    const d1 = part.byDetector!.find(d => d.detectorId === 'd1')!;

    expect(d1.dismissed).toBe(2);
    expect(d1.snoozed).toBe(1);
    /* Three views, two dismissals (one a snooze): one left, not two. */
    expect(d1.seenAndLeft).toBe(1);
  });

  it('still ignores rows with no detector or an unknown action', async () => {
    const { injected } = readers({
      data: [row(null, 'acted'), row('d1', 'something_else'), row('d1', 'acted')],
      error: null,
    });

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.byDetector).toHaveLength(1);
    expect(part.byDetector![0].acted).toBe(1);
    /* Counted in the denominator, as before. */
    expect(part.everShown).toBe(3);
  });
});

describe('outcome verdicts ride on the same part', () => {
  it('carries per-detector verdict counts', async () => {
    const { injected } = readers(
      { data: [row('d1', 'acted')], error: null },
      new Map([['d1', { improved: 2, worsened: 0, unchanged: 1, unmeasurable: 3 }]])
    );

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.outcomes).toEqual([
      { detectorId: 'd1', improved: 2, worsened: 0, unchanged: 1, unmeasurable: 3 },
    ]);
  });

  it('an unreadable verdict read costs the outcomes, not the history', async () => {
    const { injected } = readers({ data: [row('d1', 'acted')], error: null }, null);

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.read.state).toBe('ok');
    expect(part.byDetector).toHaveLength(1);
    expect(part.outcomes).toBeNull();
  });

  it('a verdict read that throws is caught, logged once, and costs only the outcomes', async () => {
    const { injected } = readers({ data: [row('d1', 'acted')], error: null }, new Error('throws'));

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect(part.read.state).toBe('ok');
    expect(part.outcomes).toBeNull();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});

describe('the interpreter does not query', () => {
  it('has no .from( of its own', () => {
    const src = require('fs')
      .readFileSync(require('path').join(__dirname, '..', 'attention.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');

    expect(src).not.toMatch(/\.from\(/);
  });
});
