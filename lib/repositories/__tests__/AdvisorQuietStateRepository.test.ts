/**
 * `AdvisorQuietStateRepository` (Learning Loop Phase B, slice B-4, migration
 * 20261152). One describe per method, through an injected client that records
 * every statement, plus the invariants the SA asked to be pinned:
 *
 *   - every statement names the caller's `userId` (CLAUDE.md rule 4);
 *   - WR-1: `startSpell` inserts first and updates only on 23505; no update
 *     ever uses `.or()` or `.select()`; each update asks `{ count: 'exact' }`
 *     and the outcome is read from `count`;
 *   - a row that is quiet now is never touched (asked once per spell);
 *   - there is no delete method;
 *   - an error is returned, never thrown and never turned into "no rows".
 *
 * No network: the client is a fake (tests/jest-no-network.ts).
 */

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn() };
mockLogger.child.mockReturnValue(mockLogger);
jest.mock('@/lib/logger', () => ({ createLogger: () => mockLogger }));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { readFileSync } from 'fs';
import { join } from 'path';
import { AdvisorQuietStateRepository, QUIET_SPELL_DAYS } from '../AdvisorQuietStateRepository';

type Call = { method: string; args: unknown[] };
type Result = { data?: unknown; error: unknown; count?: number | null };

/**
 * A fake client. Each `.from()` starts a new statement; statements resolve, in
 * order, to the queued results. `statements[i]` is the call list of statement i.
 */
function client(results: Result[]) {
  const statements: Call[][] = [];
  const queue = [...results];
  const from = (...args: unknown[]) => {
    const calls: Call[] = [{ method: 'from', args }];
    statements.push(calls);
    const result = queue.shift() ?? { data: null, error: new Error('unexpected statement') };
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'insert', 'update', 'delete', 'eq', 'in', 'lt', 'gt', 'or', 'order', 'limit']) {
      chain[method] = (...a: unknown[]) => {
        calls.push({ method, args: a });
        return chain;
      };
    }
    chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
    return chain;
  };
  return { statements, supabase: { from } as never };
}

const USER = '22222222-2222-4222-8222-222222222222';
const TYPE = 'revenue_drop';
const INSIGHT = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-08T12:00:00.000Z');
/** The triggering press as the database stamped it, a little AFTER the app's now (WR-2). */
const RUN_ENDS_AT = '2026-12-08T12:00:00.412718+00:00';

const methodsOf = (calls: Call[]) => calls.map((c) => c.method);
const argsOf = (calls: Call[], method: string) => calls.filter((c) => c.method === method).map((c) => c.args);
const uniqueViolation = { code: '23505', message: 'duplicate key value violates unique constraint' };

beforeEach(() => {
  jest.clearAllMocks();
  mockLogger.child.mockReturnValue(mockLogger);
});

describe('every statement is user-scoped and no update uses .or() or .select() (WR-1)', () => {
  it('holds across all four methods, on every path', async () => {
    const c = client([
      { data: [], error: null }, // listForUser
      { error: uniqueViolation }, // startSpell insert
      { error: null, count: 0 }, // from shown
      { error: null, count: 1 }, // from lapsed
      { error: null, count: 1 }, // answer
      { error: null, count: 1 }, // showAgain
    ]);
    const repo = new AdvisorQuietStateRepository(c.supabase);
    await repo.listForUser(USER);
    await repo.startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);
    await repo.answer(USER, TYPE, 'not_now', NOW);
    await repo.showAgain(USER, TYPE, NOW);

    expect(c.statements).toHaveLength(6);
    for (const calls of c.statements) {
      expect(calls[0]).toEqual({ method: 'from', args: ['advisor_quiet_state'] });
      const methods = methodsOf(calls);
      expect(methods).not.toContain('or');
      expect(methods).not.toContain('delete');
      if (methods.includes('insert')) {
        expect((argsOf(calls, 'insert')[0][0] as { user_id: string }).user_id).toBe(USER);
        expect(methods).not.toContain('select');
      } else {
        expect(argsOf(calls, 'eq')).toContainEqual(['user_id', USER]);
      }
      if (methods.includes('update')) {
        expect(methods).not.toContain('select');
        expect(argsOf(calls, 'update')[0][1]).toEqual({ count: 'exact' });
      }
    }
  });
});

describe('listForUser', () => {
  it('reads the reviewed columns for this owner, at most 1,000 rows, and returns them', async () => {
    const rows = [
      { recommendation_type: 'a', state: 'shown', hidden_until: null, run_from: '2026-12-01T00:00:00Z', insight_id: null, updated_at: '2026-12-01T00:00:00Z' },
    ];
    const c = client([{ data: rows, error: null }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).listForUser(USER);

    expect(result).toEqual({ data: rows, error: null });
    const calls = c.statements[0];
    expect(argsOf(calls, 'select')).toEqual([['recommendation_type, state, hidden_until, run_from, insight_id, updated_at']]);
    expect(argsOf(calls, 'eq')).toEqual([['user_id', USER]]);
    expect(argsOf(calls, 'limit')).toEqual([[1000]]);
  });

  it('an empty result is an empty list, not null', async () => {
    const c = client([{ data: null, error: null }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).listForUser(USER)).toEqual({ data: [], error: null });
  });

  it('a failed read is returned as an error, never as no rows', async () => {
    const boom = { code: '42P01', message: 'relation does not exist' };
    const c = client([{ data: null, error: boom }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).listForUser(USER);
    expect(result.data).toBeNull();
    expect(result.error).toBe(boom);
  });
});

describe('startSpell', () => {
  it('inserts first: quiet_unanswered, 30 days from now, run_from the database time of the triggering press (WR-2)', async () => {
    const c = client([{ error: null }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);

    expect(result).toEqual({ data: { started: true }, error: null });
    expect(c.statements).toHaveLength(1);
    expect(methodsOf(c.statements[0])).toEqual(['from', 'insert']);
    expect(argsOf(c.statements[0], 'insert')[0][0]).toEqual({
      user_id: USER,
      recommendation_type: TYPE,
      state: 'quiet_unanswered',
      hidden_until: new Date(NOW.getTime() + QUIET_SPELL_DAYS * 86_400_000).toISOString(),
      run_from: RUN_ENDS_AT,
      insight_id: INSIGHT,
      updated_at: NOW.toISOString(),
    });
    expect(QUIET_SPELL_DAYS).toBe(30);
  });

  it('on 23505 restarts a shown row first, and stops there when it matched', async () => {
    const c = client([{ error: uniqueViolation }, { error: null, count: 1 }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);

    expect(result).toEqual({ data: { started: true }, error: null });
    expect(c.statements).toHaveLength(2);
    const update = c.statements[1];
    expect(methodsOf(update)).toEqual(['from', 'update', 'eq', 'eq', 'eq']);
    expect(argsOf(update, 'eq')).toEqual([['user_id', USER], ['recommendation_type', TYPE], ['state', 'shown']]);
    expect(argsOf(update, 'update')[0][0]).toMatchObject({ state: 'quiet_unanswered', run_from: RUN_ENDS_AT, insight_id: INSIGHT });
  });

  it('then restarts a dated quiet row only once its date has passed', async () => {
    const c = client([{ error: uniqueViolation }, { error: null, count: 0 }, { error: null, count: 1 }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);

    expect(result).toEqual({ data: { started: true }, error: null });
    const lapsed = c.statements[2];
    expect(methodsOf(lapsed)).toEqual(['from', 'update', 'eq', 'eq', 'in', 'lt']);
    expect(argsOf(lapsed, 'in')).toEqual([['state', ['quiet_not_now', 'quiet_unanswered']]]);
    expect(argsOf(lapsed, 'lt')).toEqual([['hidden_until', NOW.toISOString()]]);
  });

  it('a row that is quiet now (both updates match nothing) is left alone: started false, no third statement', async () => {
    const c = client([{ error: uniqueViolation }, { error: null, count: 0 }, { error: null, count: 0 }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);

    expect(result).toEqual({ data: { started: false }, error: null });
    expect(c.statements).toHaveLength(3);
  });

  it('started is count === 1, nothing else (a null count is not a start)', async () => {
    const c = client([{ error: uniqueViolation }, { error: null, count: null }, { error: null, count: null }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);
    expect(result.data).toEqual({ started: false });
  });

  it('an insert error that is not 23505 is returned, and no update runs', async () => {
    const boom = { code: '23503', message: 'insert or update violates foreign key constraint' };
    const c = client([{ error: boom }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);

    expect(result).toEqual({ data: null, error: boom });
    expect(c.statements).toHaveLength(1);
    expect(mockLogger.error).toHaveBeenCalledTimes(1);
  });

  it('a failed update is returned, never swallowed', async () => {
    const boom = { code: '57014', message: 'canceling statement due to statement timeout' };
    const c = client([{ error: uniqueViolation }, { error: boom, count: null }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, RUN_ENDS_AT, NOW);
    expect(result).toEqual({ data: null, error: boom });
  });

  it('refuses a run end that is not a timestamp, before any statement', async () => {
    const c = client([]);
    const result = await new AdvisorQuietStateRepository(c.supabase).startSpell(USER, TYPE, INSIGHT, 'not a date', NOW);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(c.statements).toHaveLength(0);
  });
});

describe('answer', () => {
  it('not_now: quiet_not_now, keeps hidden_until, only from an open quiet_unanswered row', async () => {
    const c = client([{ error: null, count: 1 }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).answer(USER, TYPE, 'not_now', NOW);

    expect(result).toEqual({ data: { answered: true }, error: null });
    const calls = c.statements[0];
    const patch = argsOf(calls, 'update')[0][0] as Record<string, unknown>;
    expect(patch).toEqual({ state: 'quiet_not_now', updated_at: NOW.toISOString() });
    expect('hidden_until' in patch).toBe(false);
    expect(argsOf(calls, 'eq')).toEqual([['user_id', USER], ['recommendation_type', TYPE], ['state', 'quiet_unanswered']]);
    expect(argsOf(calls, 'gt')).toEqual([['hidden_until', NOW.toISOString()]]);
  });

  it('not_relevant: quiet_not_relevant with hidden_until NULL (until undone, no sentinel date)', async () => {
    const c = client([{ error: null, count: 1 }]);
    await new AdvisorQuietStateRepository(c.supabase).answer(USER, TYPE, 'not_relevant', NOW);
    expect(argsOf(c.statements[0], 'update')[0][0]).toEqual({
      state: 'quiet_not_relevant',
      hidden_until: null,
      updated_at: NOW.toISOString(),
    });
  });

  it('no open question (already answered, lapsed or never asked) answers false', async () => {
    const c = client([{ error: null, count: 0 }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).answer(USER, TYPE, 'not_now', NOW)).toEqual({
      data: { answered: false },
      error: null,
    });
  });

  it('a failed update is returned, never swallowed', async () => {
    const boom = { code: '08006', message: 'connection failure' };
    const c = client([{ error: boom, count: null }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).answer(USER, TYPE, 'not_relevant', NOW)).toEqual({
      data: null,
      error: boom,
    });
  });
});

describe('showAgain', () => {
  it('sets shown, no date, and run_from now, for this owner and type only, and only from a quiet state', async () => {
    const c = client([{ error: null, count: 1 }]);
    const result = await new AdvisorQuietStateRepository(c.supabase).showAgain(USER, TYPE, NOW);

    expect(result).toEqual({ data: { found: true, changed: true }, error: null });
    expect(c.statements).toHaveLength(1);
    const calls = c.statements[0];
    expect(argsOf(calls, 'update')[0][0]).toEqual({
      state: 'shown',
      hidden_until: null,
      run_from: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
    expect(argsOf(calls, 'eq')).toEqual([['user_id', USER], ['recommendation_type', TYPE]]);
    expect(argsOf(calls, 'in')).toEqual([['state', ['quiet_not_now', 'quiet_not_relevant', 'quiet_unanswered']]]);
  });

  it('a type the caller has no row for is found false (the route answers 404 with no write)', async () => {
    const c = client([{ error: null, count: 0 }, { error: null, count: 0 }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).showAgain(USER, 'someone_elses_type', NOW)).toEqual({
      data: { found: false, changed: false },
      error: null,
    });
    /* The follow-up is a head-only count for this owner, never a write. */
    const probe = c.statements[1];
    expect(methodsOf(probe)).not.toContain('update');
    expect(argsOf(probe, 'select')[0]).toEqual(['recommendation_type', { count: 'exact', head: true }]);
    expect(argsOf(probe, 'eq')).toEqual([['user_id', USER], ['recommendation_type', 'someone_elses_type']]);
  });

  it('a row already shown is a no-op (SA B-4 suggestion): found, nothing changed, run_from untouched', async () => {
    const c = client([{ error: null, count: 0 }, { error: null, count: 1 }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).showAgain(USER, TYPE, NOW)).toEqual({
      data: { found: true, changed: false },
      error: null,
    });
    /* The only update matched nothing because it is limited to quiet states. */
    expect(c.statements.flatMap((calls) => methodsOf(calls)).filter((m) => m === 'update')).toHaveLength(1);
  });

  it('a failed update is returned, never swallowed', async () => {
    const boom = { code: '42501', message: 'permission denied' };
    const c = client([{ error: boom, count: null }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).showAgain(USER, TYPE, NOW)).toEqual({ data: null, error: boom });
  });

  it('a failed follow-up count is returned, never read as "no row"', async () => {
    const boom = { code: '57014', message: 'canceling statement due to statement timeout' };
    const c = client([{ error: null, count: 0 }, { error: boom, count: null }]);
    expect(await new AdvisorQuietStateRepository(c.supabase).showAgain(USER, TYPE, NOW)).toEqual({ data: null, error: boom });
  });
});

describe('no delete method', () => {
  it('the class exposes exactly the four methods, and the source holds no .delete(', () => {
    const methods = Object.getOwnPropertyNames(AdvisorQuietStateRepository.prototype).filter((name) => name !== 'constructor');
    expect(methods.sort()).toEqual(['answer', 'listForUser', 'showAgain', 'startSpell']);
    const source = readFileSync(join(process.cwd(), 'lib/repositories/AdvisorQuietStateRepository.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(source).not.toMatch(/\.delete\(/);
    expect(source).not.toMatch(/\.or\(/);
    expect(source).not.toMatch(/\.upsert\(/);
  });
});
