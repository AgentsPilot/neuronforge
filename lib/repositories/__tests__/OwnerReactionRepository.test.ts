/**
 * OwnerReactionRepository (learning loop Phase A, slice 1, R-5 / A0-R9): the
 * one selector and writer of `owner_insight_history`.
 *
 * What is pinned here:
 *   - `listSince` is user-scoped, windowed by TIME (never a row limit), reads
 *     every page rather than stopping at PostgREST's silent 1000-row cap, and
 *     returns an error rather than a partial history;
 *   - `logInsightAction` CHECKS the insert error (supabase-js returns it rather
 *     than throwing, which is how the old write lost rows silently), logs it
 *     exactly once, returns it, and never throws;
 *   - the insert is an allow-list: nothing a caller adds reaches the row.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

const mockLogger: Record<string, jest.Mock | (() => unknown)> = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};
mockLogger.child = () => mockLogger;

jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));

import { OwnerReactionRepository } from '../OwnerReactionRepository';

type Call = { method: string; args: unknown[] };

/**
 * A recording client. `pages` is the result of each successive awaited query,
 * in order; the last one repeats if more are awaited.
 */
function recordingClient(pages: Array<{ data?: unknown; error: unknown }>) {
  const calls: Call[] = [];
  let awaited = 0;
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'insert', 'eq', 'gte', 'order', 'range']) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => void) => {
    const result = pages[Math.min(awaited, pages.length - 1)];
    awaited += 1;
    resolve(result);
  };
  const client = {
    from: (table: string) => {
      calls.push({ method: 'from', args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const USER = '11111111-1111-1111-1111-111111111111';
const SINCE = new Date('2026-09-08T00:00:00.000Z');

const row = (detector_id: string, action: string) => ({
  detector_id,
  action,
  created_at: '2026-11-01T00:00:00.000Z',
});

beforeEach(() => {
  (mockLogger.error as jest.Mock).mockClear();
  (mockLogger.warn as jest.Mock).mockClear();
});

describe('listSince', () => {
  it('reads the owner_insight_history window for this user only, newest first', async () => {
    const { client, calls } = recordingClient([{ data: [row('d1', 'acted')], error: null }]);

    const result = await new OwnerReactionRepository(client).listSince(USER, SINCE);

    expect(result).toEqual({ data: [row('d1', 'acted')], error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['owner_insight_history'] });
    expect(calls).toContainEqual({ method: 'eq', args: ['user_id', USER] });
    expect(calls).toContainEqual({ method: 'gte', args: ['created_at', SINCE.toISOString()] });
    expect(calls).toContainEqual({ method: 'order', args: ['created_at', { ascending: false }] });
  });

  it('is a window by time, never a row limit', async () => {
    const { client, calls } = recordingClient([{ data: [], error: null }]);

    await new OwnerReactionRepository(client).listSince(USER, SINCE);

    /* `.range` pages; `.limit` would be the row cap R-5 removed. */
    expect(calls.find(c => c.method === 'limit')).toBeUndefined();
  });

  it('reads past the first 1000 rows instead of stopping at the silent cap', async () => {
    const full = Array.from({ length: 1000 }, () => row('d1', 'viewed'));
    const { client, calls } = recordingClient([
      { data: full, error: null },
      { data: [row('d2', 'acted')], error: null },
    ]);

    const result = await new OwnerReactionRepository(client).listSince(USER, SINCE);

    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(1001);
    expect(calls.filter(c => c.method === 'range').map(c => c.args)).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('returns an empty list, not an error, when she has no history in the window', async () => {
    const { client } = recordingClient([{ data: [], error: null }]);

    const result = await new OwnerReactionRepository(client).listSince(USER, SINCE);

    expect(result).toEqual({ data: [], error: null });
  });

  it('returns the error and no rows on a failed read, and leaves logging to the caller', async () => {
    const boom = new Error('boom');
    const { client } = recordingClient([{ data: null, error: boom }]);

    const result = await new OwnerReactionRepository(client).listSince(USER, SINCE);

    expect(result.data).toBeNull();
    expect(result.error).toBe(boom);
    /* `learnAttention` logs it at `error`; one failed read, one line. */
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('never returns half a history when a later page fails', async () => {
    const full = Array.from({ length: 1000 }, () => row('d1', 'viewed'));
    const { client } = recordingClient([
      { data: full, error: null },
      { data: null, error: new Error('page two failed') },
    ]);

    const result = await new OwnerReactionRepository(client).listSince(USER, SINCE);

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});

describe('logInsightAction', () => {
  const input = {
    userId: USER,
    insightId: 'ins-1',
    action: 'acted' as const,
    detectorId: 'cash_ar_overdue',
    category: 'cash_flow',
    severity: 'high',
    timeToActionSeconds: 42,
  };

  it('inserts exactly the allow-listed fields, with the caller user_id', async () => {
    const { client, calls } = recordingClient([{ error: null }]);

    const result = await new OwnerReactionRepository(client).logInsightAction({
      ...input,
      // A caller-injected field must never be forwarded.
      ...({ was_helpful: true, user_id: 'someone-else' } as object),
    } as typeof input);

    expect(result).toEqual({ data: true, error: null });
    expect(calls[0]).toEqual({ method: 'from', args: ['owner_insight_history'] });
    expect(calls.find(c => c.method === 'insert')?.args[0]).toEqual({
      insight_id: 'ins-1',
      action: 'acted',
      detector_id: 'cash_ar_overdue',
      category: 'cash_flow',
      severity: 'high',
      time_to_action_seconds: 42,
      user_id: USER,
    });
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('checks the insert error: an error result and exactly one error log line', async () => {
    const rejected = Object.assign(new Error('violates check constraint'), { code: '23514' });
    const { client } = recordingClient([{ error: rejected }]);

    const result = await new OwnerReactionRepository(client).logInsightAction(input);

    expect(result.data).toBeNull();
    expect(result.error).toBe(rejected);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
    expect((mockLogger.error as jest.Mock).mock.calls[0][0]).toEqual({ err: rejected });
  });

  it('never throws, even when the client itself throws', async () => {
    const client = {
      from: () => {
        throw new Error('network gone');
      },
    } as unknown as SupabaseClient;

    await expect(new OwnerReactionRepository(client).logInsightAction(input)).resolves.toEqual({
      data: null,
      error: expect.any(Error),
    });
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });
});
