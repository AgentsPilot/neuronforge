/**
 * `InsightRepository.findTitlesByIds` (learning loop Phase B, B-6): the hidden
 * list's fallback label, read per owner only (tenant-isolation-guard).
 *
 * The ids come from the owner's quiet-state rows, whose foreign key proves
 * only that an insight exists, not whose it is. So the read must be
 * `.eq('user_id', userId)`, `id, title` only, one batched `.in('id', ids)`,
 * and an empty list reads nothing. An error is returned, never swallowed.
 *
 * No network: an injected client records every call.
 */

import { InsightRepository } from '../InsightRepository';

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

type Call = { method: string; args: unknown[] };

function client(result: { data: unknown; error: unknown }) {
  const statements: Call[][] = [];
  const from = (...args: unknown[]) => {
    const calls: Call[] = [{ method: 'from', args }];
    statements.push(calls);
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'limit', 'order']) {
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

const USER = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

describe('findTitlesByIds', () => {
  it('one user-scoped read of id and title for the ids, de-duplicated', async () => {
    const c = client({ data: [{ id: A, title: 'Cold leads' }], error: null });
    const result = await new InsightRepository(c.supabase).findTitlesByIds(USER, [A, B, A]);

    expect(result).toEqual({ data: [{ id: A, title: 'Cold leads' }], error: null });
    expect(c.statements).toHaveLength(1);
    const calls = c.statements[0];
    expect(calls[0]).toEqual({ method: 'from', args: ['insights'] });
    expect(calls.find((x) => x.method === 'select')?.args).toEqual(['id, title']);
    expect(calls.filter((x) => x.method === 'eq').map((x) => x.args)).toEqual([['user_id', USER]]);
    expect(calls.find((x) => x.method === 'in')?.args).toEqual(['id', [A, B]]);
  });

  it('an empty list reads nothing', async () => {
    const c = client({ data: [], error: null });
    expect(await new InsightRepository(c.supabase).findTitlesByIds(USER, [])).toEqual({ data: [], error: null });
    expect(c.statements).toHaveLength(0);
  });

  it('an error is returned, never turned into "no titles"', async () => {
    const boom = { code: '57014', message: 'timeout' };
    const c = client({ data: null, error: boom });
    expect(await new InsightRepository(c.supabase).findTitlesByIds(USER, [A])).toEqual({ data: null, error: boom });
  });
});
