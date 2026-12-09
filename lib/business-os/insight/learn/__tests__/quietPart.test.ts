/**
 * The `quiet` part (learning loop Phase B, B-4: SB-3, B1-R3, B1-R8, OB-1,
 * OB-9, SA WR-2 and WR-3).
 *
 * Readers are injected, so these pin the DECISION without a database:
 *   - WR-3: with no quiet reader, `quiet` is absent and the table is not read;
 *   - effective quiet at `now` (Not now ahead / behind, Not relevant on day 100);
 *   - the run counts only reactions after `run_from`, the whole window with no
 *     row (OB-9), exposures neither count nor break, an approval resets;
 *   - WR-2: `runEndsAt` is the newest counted reaction's database time, and a
 *     triggering row stamped later than the app's `now` is not counted after
 *     the spell;
 *   - advisor rows only (OB-1);
 *   - an unreadable quiet state is one `error` line and costs only `quiet`; an
 *     unreadable history keeps `active`.
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { learnAttention, learnQuiet, type AttentionReaders, type QuietReaders } from '../attention';
import type { AdvisorQuietStateRow, OwnerReactionRow } from '@/lib/repositories/types';

const USER = 'u1';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString();

/** A legacy advisor row (action only), the shape the advisor card still writes. */
const advisor = (detector: string, action: string, created_at: string): OwnerReactionRow => ({
  detector_id: detector,
  action,
  created_at,
});

const quietRow = (type: string, over: Partial<AdvisorQuietStateRow> = {}): AdvisorQuietStateRow => ({
  recommendation_type: type,
  state: 'quiet_not_now',
  hidden_until: iso(10),
  run_from: iso(-20),
  insight_id: null,
  updated_at: iso(-20),
  ...over,
});

type HistoryResult = { data: OwnerReactionRow[] | null; error: Error | null };
type QuietResult = { data: AdvisorQuietStateRow[] | null; error: Error | null };

function readers(history: HistoryResult, quiet?: QuietResult) {
  const listSince = jest.fn(async () => history);
  const verdictCountsSince = jest.fn(async () => new Map());
  const listForUser = jest.fn(async () => quiet ?? { data: [], error: null });
  return { listSince, verdictCountsSince, listForUser };
}

beforeEach(() => {
  mockLogger.error.mockClear();
  mockLogger.warn.mockClear();
});

describe('WR-3: no quiet reader, no quiet part, no read', () => {
  it('learnAttention without the reader carries no quiet and never reads the table', async () => {
    const r = readers({ data: [advisor('a', 'dismissed', iso(-1))], error: null });
    const injected: AttentionReaders = { reactions: { listSince: r.listSince }, measurements: { verdictCountsSince: r.verdictCountsSince } };

    const part = await learnAttention({} as never, USER, NOW, injected);

    expect('quiet' in part).toBe(false);
    expect(r.listForUser).not.toHaveBeenCalled();
  });

  it('with the reader passed, learnAttention reads it once beside the history and returns quiet', async () => {
    const r = readers({ data: [], error: null }, { data: [quietRow('a')], error: null });
    const part = await learnAttention({} as never, USER, NOW, {
      reactions: { listSince: r.listSince },
      measurements: { verdictCountsSince: r.verdictCountsSince },
      quietState: { listForUser: r.listForUser },
    });

    expect(r.listForUser).toHaveBeenCalledTimes(1);
    expect(r.listForUser).toHaveBeenCalledWith(USER);
    expect(part.quiet?.active?.map((q) => q.recommendationType)).toEqual(['a']);
  });
});

describe('learnQuiet reads only what it needs', () => {
  it('{ runs: false } reads the quiet state only, never the history', async () => {
    const r = readers({ data: [], error: null }, { data: [quietRow('a')], error: null });
    const part = await learnQuiet({} as never, USER, NOW, { runs: false }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });

    expect(r.listSince).not.toHaveBeenCalled();
    expect(part.read.state).toBe('ok');
    expect(part.runByType).toBeNull();
    expect(part.runEndsAt).toBeNull();
    expect(part.active).toHaveLength(1);
  });

  it('{ runsFor } reads the 90-day history too and counts only the pressed type', async () => {
    const r = readers({
      data: [advisor('a', 'dismissed', iso(-1)), advisor('b', 'dismissed', iso(-2))],
      error: null,
    });
    const part = await learnQuiet({} as never, USER, NOW, { runsFor: 'a' }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });

    expect(r.listSince).toHaveBeenCalledWith(USER, new Date(NOW.getTime() - 90 * DAY));
    expect(part.runByType).toEqual({ a: 1 });
  });
});

describe('effective quiet at now', () => {
  async function activeFor(rows: AdvisorQuietStateRow[]) {
    const r = readers({ data: [], error: null }, { data: rows, error: null });
    const part = await learnQuiet({} as never, USER, NOW, { runs: false }, { quietState: { listForUser: r.listForUser } });
    return part.active?.map((q) => q.recommendationType) ?? null;
  }

  it('Not now with its date ahead is quiet; with its date passed it is not', async () => {
    expect(await activeFor([quietRow('ahead', { hidden_until: iso(1) }), quietRow('behind', { hidden_until: iso(-1) })])).toEqual(['ahead']);
  });

  it('unanswered counts as Not now: quiet while its 30 days run', async () => {
    expect(await activeFor([quietRow('open', { state: 'quiet_unanswered', hidden_until: iso(29) })])).toEqual(['open']);
  });

  it('Not relevant with no date is quiet on day 100, past the 90-day window', async () => {
    const r = readers({ data: [], error: null }, {
      data: [quietRow('gone', { state: 'quiet_not_relevant', hidden_until: null, run_from: iso(-100), insight_id: 'i-1' })],
      error: null,
    });
    const part = await learnQuiet({} as never, USER, NOW, { runs: false }, { quietState: { listForUser: r.listForUser } });
    expect(part.active).toEqual([
      { recommendationType: 'gone', state: 'quiet_not_relevant', hiddenUntil: null, insightId: 'i-1' },
    ]);
  });

  it('shown is never quiet', async () => {
    expect(await activeFor([quietRow('back', { state: 'shown', hidden_until: null })])).toEqual([]);
  });
});

describe('the run after run_from (B1-R3, OB-9)', () => {
  async function runs(history: OwnerReactionRow[], rows: AdvisorQuietStateRow[] = [], type = 'a') {
    const r = readers({ data: history, error: null }, { data: rows, error: null });
    return learnQuiet({} as never, USER, NOW, { runsFor: type }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });
  }

  it('with no row the whole window counts (OB-9): three dismissals from weeks ago make a run of 3', async () => {
    const part = await runs([
      advisor('a', 'dismissed', iso(-10)),
      advisor('a', 'snoozed', iso(-40)),
      advisor('a', 'dismissed', iso(-80)),
    ]);
    expect(part.runByType).toEqual({ a: 3 });
    expect(part.runEndsAt).toEqual({ a: iso(-10) });
  });

  it('reactions at or before run_from never count', async () => {
    const part = await runs(
      [
        advisor('a', 'dismissed', iso(-1)),
        advisor('a', 'dismissed', iso(-5)), // exactly at run_from
        advisor('a', 'dismissed', iso(-9)),
      ],
      [quietRow('a', { state: 'quiet_not_now', hidden_until: iso(-2), run_from: iso(-5) })]
    );
    expect(part.runByType).toEqual({ a: 1 });
  });

  it('exposures neither count nor break the run', async () => {
    const part = await runs([
      advisor('a', 'viewed', iso(-1)),
      advisor('a', 'dismissed', iso(-2)),
      advisor('a', 'viewed', iso(-3)),
      advisor('a', 'dismissed', iso(-4)),
    ]);
    expect(part.runByType).toEqual({ a: 2 });
    expect(part.runEndsAt).toEqual({ a: iso(-2) });
  });

  it('an approval between dismissals resets the run', async () => {
    const part = await runs([
      advisor('a', 'dismissed', iso(-1)),
      advisor('a', 'acted', iso(-2)),
      advisor('a', 'dismissed', iso(-3)),
      advisor('a', 'dismissed', iso(-4)),
    ]);
    expect(part.runByType).toEqual({ a: 1 });
  });

  it('a run of 0 has no run end', async () => {
    const part = await runs([advisor('a', 'acted', iso(-1)), advisor('a', 'dismissed', iso(-2))]);
    expect(part.runByType).toEqual({ a: 0 });
    expect(part.runEndsAt).toEqual({});
  });

  it('advisor rows only (OB-1): Needs-you and held rows of the same type never count', async () => {
    const needsYou: OwnerReactionRow = { detector_id: null, action: null, reaction: 'dismissed', recommendation_type: 'a', gap_id: 'invoice_overdue', surface: 'needs_you', created_at: iso(-1) };
    const held: OwnerReactionRow = { detector_id: null, action: null, reaction: 'dismissed', recommendation_type: 'a', gap_id: 'held_for_approval', surface: 'needs_you', created_at: iso(-2) };
    const part = await runs([needsYou, held, advisor('a', 'dismissed', iso(-3))]);
    expect(part.runByType).toEqual({ a: 1 });
  });
});

describe('WR-2: run_from is the database time of the triggering press', () => {
  it('runEndsAt is the created_at of the newest counted reaction, as read (microseconds kept)', async () => {
    /* The function clock is behind the database: the press is stamped after the app's now. */
    const pressAt = '2026-12-08T12:00:00.412718+00:00';
    const r = readers({
      data: [advisor('a', 'dismissed', pressAt), advisor('a', 'dismissed', iso(-1)), advisor('a', 'dismissed', iso(-2))],
      error: null,
    });
    const part = await learnQuiet({} as never, USER, NOW, { runsFor: 'a' }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });
    expect(part.runByType).toEqual({ a: 3 });
    expect(part.runEndsAt).toEqual({ a: pressAt });
  });

  it('after the spell (run_from = runEndsAt) the triggering press is not counted, and one later dismissal is a run of 1, not 2', async () => {
    const pressAt = '2026-12-08T12:00:00.412718+00:00';
    const later = '2026-12-20T09:00:00.000000+00:00';
    const history = [advisor('a', 'dismissed', later), advisor('a', 'dismissed', pressAt), advisor('a', 'dismissed', iso(-1))];
    const r = readers({ data: history, error: null }, {
      data: [quietRow('a', { state: 'quiet_not_now', hidden_until: iso(-1), run_from: pressAt })],
      error: null,
    });
    const part = await learnQuiet({} as never, USER, new Date('2026-12-20T10:00:00.000Z'), { runsFor: 'a' }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });
    expect(part.runByType).toEqual({ a: 1 });
    expect(part.runEndsAt).toEqual({ a: later });
  });
});

describe('each read fails on its own (SA condition 3)', () => {
  it('an unreadable quiet state logs once at error, gives active null, and leaves byType and byDetector unchanged', async () => {
    const history = [advisor('a', 'dismissed', iso(-1)), advisor('a', 'viewed', iso(-2))];
    const base = readers({ data: history, error: null });
    const without = await learnAttention({} as never, USER, NOW, {
      reactions: { listSince: base.listSince },
      measurements: { verdictCountsSince: base.verdictCountsSince },
    });
    mockLogger.error.mockClear();

    const boom = new Error('quiet boom');
    const failing = readers({ data: history, error: null }, { data: null, error: boom });
    const withFailing = await learnAttention({} as never, USER, NOW, {
      reactions: { listSince: failing.listSince },
      measurements: { verdictCountsSince: failing.verdictCountsSince },
      quietState: { listForUser: failing.listForUser },
    });

    expect(withFailing.quiet).toEqual({
      read: { state: 'unreadable', onUnknown: 'assume_absent', reason: 'advisor_quiet_state unreadable' },
      active: null,
      runByType: null,
      runEndsAt: null,
    });
    expect(withFailing.read.state).toBe('ok');
    expect(withFailing.byType).toEqual(without.byType);
    expect(withFailing.byDetector).toEqual(without.byDetector);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect(mockLogger.error.mock.calls[0][0]).toMatchObject({ err: boom, userId: USER });
  });

  it('a quiet reader that throws is the same as one that returns an error: never a rejection', async () => {
    const r = readers({ data: [], error: null });
    const part = await learnQuiet({} as never, USER, NOW, { runs: false }, {
      quietState: { listForUser: jest.fn(async () => { throw new Error('socket'); }) },
    });
    expect(part.active).toBeNull();
    expect(r.listSince).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('an unreadable history keeps active, gives runByType null, and the part says partial', async () => {
    const r = readers({ data: null, error: new Error('history boom') }, { data: [quietRow('a')], error: null });
    const part = await learnQuiet({} as never, USER, NOW, { runsFor: 'a' }, {
      quietState: { listForUser: r.listForUser },
      reactions: { listSince: r.listSince },
    });
    expect(part.active?.map((q) => q.recommendationType)).toEqual(['a']);
    expect(part.runByType).toBeNull();
    expect(part.runEndsAt).toBeNull();
    expect(part.read.state).toBe('partial');
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('learnAttention with an unreadable history still returns quiet.active beside the unreadable ranking', async () => {
    const r = readers({ data: null, error: new Error('history boom') }, { data: [quietRow('a')], error: null });
    const part = await learnAttention({} as never, USER, NOW, {
      reactions: { listSince: r.listSince },
      measurements: { verdictCountsSince: r.verdictCountsSince },
      quietState: { listForUser: r.listForUser },
    });
    expect(part.read.state).toBe('unreadable');
    expect(part.byType).toBeNull();
    expect(part.quiet?.active?.map((q) => q.recommendationType)).toEqual(['a']);
    expect(part.quiet?.runByType).toBeNull();
    /* The history's own line only: the quiet state was fine. */
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('quiet-state rows never enter byType or byDetector (they are not reactions)', async () => {
    const r = readers({ data: [], error: null }, { data: [quietRow('a'), quietRow('b', { state: 'shown', hidden_until: null })], error: null });
    const part = await learnAttention({} as never, USER, NOW, {
      reactions: { listSince: r.listSince },
      measurements: { verdictCountsSince: r.verdictCountsSince },
      quietState: { listForUser: r.listForUser },
    });
    expect(part.byType).toEqual([]);
    expect(part.byDetector).toEqual([]);
  });
});

/* Type-level: the quiet reader is required by learnQuiet (WR-3: never built by default). */
const _requiresReader: QuietReaders = { quietState: { listForUser: async () => ({ data: [], error: null }) } };
void _requiresReader;
