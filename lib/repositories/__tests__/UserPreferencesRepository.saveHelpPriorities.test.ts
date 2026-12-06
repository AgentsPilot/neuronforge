/**
 * `saveHelpPriorities`: the array and its provenance, written together.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THESE CASES
 *
 * `help_priorities_confirmed_at` is the only proof on this platform that a
 * preference came from the OWNER rather than from an extraction, and the
 * ranking DISCARDS priorities that arrive without it. So a save that stored
 * the array and not the stamp would look like it worked and change nothing —
 * the hardest kind of failure to notice.
 *
 * An EMPTY array is a real answer. "She was asked and chose none" must stay
 * distinguishable from "never asked", which is NULL, exactly as
 * `user_preferences.timezone` keeps "not asked" apart from "chose UTC".
 * Refusing to store `[]` would collapse the two and leave the question asking
 * itself for ever.
 *
 * Mocked rather than run live: the column exists on the project now, but
 * proving my own write by setting a real owner's preferences is not a trade
 * worth making, and a mock covers the duplicate-key race that live data never
 * would.
 *
 * @module lib/repositories/__tests__/UserPreferencesRepository.saveHelpPriorities
 */

import type { SupabaseClient } from '@supabase/supabase-js';

const logged: Array<{ level: string; args: unknown[] }> = [];
jest.mock('@/lib/logger', () => {
  const make = () => {
    const logger: Record<string, unknown> = {};
    for (const level of ['info', 'warn', 'error', 'debug']) {
      logger[level] = (...args: unknown[]) => logged.push({ level, args });
    }
    logger.child = () => logger;
    return logger;
  };
  return { createLogger: () => make() };
});

import { UserPreferencesRepository } from '../UserPreferencesRepository';

type Call = { method: string; args: unknown[] };
type Result = { data?: unknown; error: unknown; count?: number | null };

function queuedClient(results: Result[]) {
  const calls: Call[] = [];
  const queue = [...results];
  const client = {
    from: () => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'maybeSingle', 'insert', 'update']) {
        builder[method] = (...args: unknown[]) => {
          calls.push({ method, args });
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown) => void) => {
        const next = queue.shift();
        if (!next) throw new Error('No queued result for this query');
        resolve({ data: null, ...next });
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return {
    client,
    calls,
    writes: () => calls.filter(c => c.method === 'update' || c.method === 'insert'),
  };
}

const USER = '22222222-2222-4222-8222-222222222222';
const STAMP = '2026-12-06T09:00:00.000Z';

const save = (client: SupabaseClient, priorities: string[]) =>
  new UserPreferencesRepository(client).saveHelpPriorities(USER, priorities, {
    confirmedAt: STAMP,
  });

beforeEach(() => {
  logged.length = 0;
});

describe('saveHelpPriorities', () => {
  it('writes the array, the stamp and updated_at in one statement', async () => {
    const { client, writes } = queuedClient([{ error: null, count: 1 }]);

    const result = await save(client, ['get_paid_faster', 'save_time']);

    expect(result).toEqual({ data: true, error: null });
    const payload = writes()[0].args[0] as Record<string, unknown>;
    expect(payload).toEqual({
      help_priorities: ['get_paid_faster', 'save_time'],
      help_priorities_confirmed_at: STAMP,
      updated_at: STAMP,
    });
  });

  it('stores an empty answer WITH a stamp, because "none of these" is an answer', async () => {
    const { client, writes } = queuedClient([{ error: null, count: 1 }]);

    const result = await save(client, []);

    expect(result.data).toBe(true);
    const payload = writes()[0].args[0] as Record<string, unknown>;
    expect(payload.help_priorities).toEqual([]);
    /* The stamp is what makes `[]` mean "asked and chose none" rather than
       "never asked". Without it the reader discards the row. */
    expect(payload.help_priorities_confirmed_at).toBe(STAMP);
  });

  it('inserts a row when there is none to update', async () => {
    const { client, writes } = queuedClient([
      { error: null, count: 0 },
      { error: null },
    ]);

    const result = await save(client, ['keep_clients']);

    expect(result.data).toBe(true);
    const inserted = writes().find(c => c.method === 'insert')!.args[0] as Record<string, unknown>;
    expect(inserted.user_id).toBe(USER);
    expect(inserted.help_priorities_confirmed_at).toBe(STAMP);
  });

  it('updates instead when the insert loses a race', async () => {
    /*
     * Two tabs, or a tab and a cron. The insert hits the unique index, so the
     * row now exists and the update that failed a moment ago will succeed.
     */
    const duplicate = { code: '23505', message: 'duplicate key value' };
    const { client } = queuedClient([
      { error: null, count: 0 },
      { error: duplicate },
      { error: null, count: 1 },
    ]);

    const result = await save(client, ['reply_faster']);

    expect(result).toEqual({ data: true, error: null });
    /* Any argument: that call logs a bare message with no context object, so
       looking at a fixed position is how this assertion first failed. */
    expect(logged.some(l => l.args.some(a => String(a).includes('concurrently')))).toBe(true);
  });

  it('reports an error rather than claiming a save', async () => {
    const { client } = queuedClient([{ error: { code: '42703', message: 'no such column' } }]);

    const result = await save(client, ['get_paid_faster']);

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(logged.some(l => l.level === 'error')).toBe(true);
  });

  it('never upserts, so another column cannot be wiped', async () => {
    /*
     * `timezone` and `preferred_language` live on the same row. An upsert with
     * a partial payload would blank them, which is why the timezone save was
     * written this way and why this copies it.
     */
    const { client, calls } = queuedClient([{ error: null, count: 1 }]);

    await save(client, ['save_time']);

    expect(calls.some(c => c.method === 'upsert')).toBe(false);
  });
});
