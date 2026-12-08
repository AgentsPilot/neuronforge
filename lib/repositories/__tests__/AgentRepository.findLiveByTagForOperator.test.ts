/**
 * `AgentRepository.findLiveByTagForOperator` (Learning Loop Phase A, slice 3;
 * CLAUDE.md asks for a unit test per new repository method).
 *
 * ⟨unscoped-by-design⟩: the operator plan-refresh script reads installs across
 * accounts. Pinned: the tag, deleted rows excluded both ways, no `user_id`
 * filter unless one account is named (then exactly that one), the lean column
 * list (each row must carry its own `user_id` for the user-scoped write that
 * follows), a stable order, paging past PostgREST's silent cap, and the
 * `{ data, error }` shape on failure.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { AgentRepository } from '@/lib/repositories/AgentRepository';

jest.mock('@/lib/logger', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), child: () => logger };
  return { createLogger: () => logger };
});

interface Page {
  select?: string;
  eqs: Array<[string, unknown]>;
  neqs: Array<[string, unknown]>;
  contains: Array<[string, unknown]>;
  is: Array<[string, unknown]>;
  orders: string[];
  range?: [number, number];
}

function mockSupabase(pages: Array<{ data?: unknown[]; error?: unknown }>) {
  const calls: Page[] = [];
  let index = -1;

  const client = {
    from: jest.fn(() => {
      index += 1;
      const page: Page = { eqs: [], neqs: [], contains: [], is: [], orders: [] };
      calls.push(page);
      const result = pages[index] ?? { data: [] };

      /* `any` (CLAUDE.md rule 6): self-referential builder, as in the sibling suites. */
      const builder: any = {
        select: (cols: string) => ((page.select = cols), builder),
        eq: (c: string, v: unknown) => (page.eqs.push([c, v]), builder),
        neq: (c: string, v: unknown) => (page.neqs.push([c, v]), builder),
        contains: (c: string, v: unknown) => (page.contains.push([c, v]), builder),
        is: (c: string, v: unknown) => (page.is.push([c, v]), builder),
        order: (c: string) => (page.orders.push(c), builder),
        range: (a: number, b: number) => ((page.range = [a, b]), builder),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
          Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(res, rej),
      };
      return builder;
    }),
  } as unknown as SupabaseClient;

  return { client, calls };
}

const TAG = 'business-os-automation';
const row = (id: string) => ({ id, user_id: 'u1', tags: [TAG], agent_config: {} });

describe('AgentRepository.findLiveByTagForOperator', () => {
  it('reads every account by default: the tag, live rows only, no user filter', async () => {
    const { client, calls } = mockSupabase([{ data: [row('a1')] }]);

    const { data, error } = await new AgentRepository(client).findLiveByTagForOperator(TAG);

    expect(error).toBeNull();
    expect(data).toEqual([row('a1')]);
    expect(calls[0].select).toBe('id, user_id, tags, agent_config');
    expect(calls[0].contains).toEqual([['tags', [TAG]]]);
    expect(calls[0].is).toEqual([['deleted_at', null]]);
    expect(calls[0].neqs).toEqual([['status', 'deleted']]);
    expect(calls[0].eqs.map(([c]) => c)).not.toContain('user_id');
    expect(calls[0].orders).toEqual(['created_at', 'id']);
  });

  it('narrows to exactly one account when one is named', async () => {
    const { client, calls } = mockSupabase([{ data: [] }]);
    await new AgentRepository(client).findLiveByTagForOperator(TAG, { userId: 'u1' });
    expect(calls[0].eqs).toEqual([['user_id', 'u1']]);
  });

  it('pages until a short page, so no install is silently left out', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => row(`a${i}`));
    const { client, calls } = mockSupabase([{ data: full }, { data: [row('last')] }]);

    const { data } = await new AgentRepository(client).findLiveByTagForOperator(TAG);

    expect(data).toHaveLength(1001);
    expect(calls.map(c => c.range)).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('returns { data: null, error } on a failed read (never throws, never partial)', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => row(`a${i}`));
    const { client } = mockSupabase([{ data: full }, { error: new Error('db down') }]);

    const { data, error } = await new AgentRepository(client).findLiveByTagForOperator(TAG);

    expect(data).toBeNull();
    expect(error).toBeInstanceOf(Error);
  });
});
