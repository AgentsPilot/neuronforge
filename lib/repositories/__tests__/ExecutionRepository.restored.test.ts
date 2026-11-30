/**
 * The three `ExecutionRepository` methods restored by PROD-1c F8-3.
 *
 * `eb223116` removed `create`, `findRunningByAgentId` and `findForStatusQuery`
 * while `app/api/run-agent/route.ts` still called them. They come back scoped
 * to the user (CLAUDE.md rule 4), which the originals were not.
 *
 * Pinned here (workplan section 6.1):
 *   R-1  `create` inserts the given `user_id` and returns the row.
 *   R-2  `create` refuses an empty `user_id` without a query.
 *   R-3  `create` returns `{ data: null, error }` on a DB error, never throws.
 *   R-4  `findRunningByAgentId` filters on agent, user and pending/running.
 *   R-5  `findForStatusQuery` always filters on `user_id`, on both branches.
 *   R-6  `findForStatusQuery` with neither id runs no query.
 *   R-7  The reads return `{ data: null, error }` on a DB error.
 *
 * The Supabase client is a chain-recording mock, so nothing reaches the network.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { ExecutionRepository } from '@/lib/repositories/ExecutionRepository';
import type { CreateExecutionInput } from '@/lib/repositories/types';

interface Call {
  table: string;
  insert?: Record<string, unknown>;
  select?: string;
  eqs: Array<[string, unknown]>;
  ins: Array<[string, unknown[]]>;
  limit?: number;
  order?: string;
}

type Result = { data: unknown; error: unknown };

function mockClient(result: Result) {
  const calls: Call[] = [];
  let current: Call;

  // A thenable builder: every chain method records and returns the builder;
  // awaiting it (or `.single()`) resolves to `result`.
  const builder: Record<string, unknown> = {
    insert: jest.fn((row: Record<string, unknown>) => { current.insert = row; return builder; }),
    select: jest.fn((cols?: string) => { current.select = cols; return builder; }),
    eq: jest.fn((col: string, val: unknown) => { current.eqs.push([col, val]); return builder; }),
    in: jest.fn((col: string, vals: unknown[]) => { current.ins.push([col, vals]); return builder; }),
    order: jest.fn((col: string) => { current.order = col; return builder; }),
    limit: jest.fn((n: number) => { current.limit = n; return builder; }),
    single: jest.fn(() => Promise.resolve(result)),
    then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };

  const from = jest.fn((table: string) => {
    current = { table, eqs: [], ins: [] };
    calls.push(current);
    return builder;
  });

  return { client: { from } as unknown as SupabaseClient, calls, from };
}

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AGENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DB_ERROR = { message: 'db down', code: 'XX000' };

const input = (overrides: Partial<CreateExecutionInput> = {}): CreateExecutionInput => ({
  agent_id: AGENT,
  user_id: USER,
  execution_type: 'manual',
  status: 'completed',
  scheduled_at: '2026-11-30T00:00:00Z',
  ...overrides,
});

describe('ExecutionRepository.create', () => {
  it('R-1 inserts into agent_executions with the given user_id and returns the row', async () => {
    const row = { id: 'exec-1', agent_id: AGENT, user_id: USER };
    const { client, calls } = mockClient({ data: row, error: null });

    const result = await new ExecutionRepository(client).create(input({ logs: { agentkit: true } }));

    expect(result).toEqual({ data: row, error: null });
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('agent_executions');
    expect(calls[0].insert).toMatchObject({
      agent_id: AGENT,
      user_id: USER,
      execution_type: 'manual',
      status: 'completed',
      logs: { agentkit: true },
      error_message: null,
      cron_expression: null,
      progress: 0,
    });
  });

  it('R-2 refuses an empty user_id and never queries', async () => {
    const { client, from } = mockClient({ data: { id: 'x' }, error: null });

    const result = await new ExecutionRepository(client).create(input({ user_id: '' }));

    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect(from).not.toHaveBeenCalled();
  });

  it('R-3 returns { data: null, error } on a DB error and does not throw', async () => {
    const { client } = mockClient({ data: null, error: DB_ERROR });

    const result = await new ExecutionRepository(client).create(input());

    expect(result).toEqual({ data: null, error: DB_ERROR });
  });
});

describe('ExecutionRepository.findRunningByAgentId', () => {
  it('R-4 filters on agent, user and pending/running, limit 5', async () => {
    const { client, calls } = mockClient({ data: [{ id: 'e' }], error: null });

    const result = await new ExecutionRepository(client).findRunningByAgentId(AGENT, USER);

    expect(result).toEqual({ data: [{ id: 'e' }], error: null });
    expect(calls[0].table).toBe('agent_executions');
    expect(calls[0].eqs).toEqual(expect.arrayContaining([['agent_id', AGENT], ['user_id', USER]]));
    expect(calls[0].ins).toEqual([['status', ['pending', 'running']]]);
    expect(calls[0].limit).toBe(5);
  });

  it('R-7 returns { data: null, error } on a DB error', async () => {
    const { client } = mockClient({ data: null, error: DB_ERROR });

    expect(await new ExecutionRepository(client).findRunningByAgentId(AGENT, USER)).toEqual({
      data: null,
      error: DB_ERROR,
    });
  });
});

describe('ExecutionRepository.findForStatusQuery', () => {
  it('R-5 filters on user_id when looking up one execution by id', async () => {
    const { client, calls } = mockClient({ data: [{ id: 'exec-1' }], error: null });

    const result = await new ExecutionRepository(client).findForStatusQuery({ userId: USER, executionId: 'exec-1' });

    expect(result).toEqual({ data: [{ id: 'exec-1' }], error: null });
    expect(calls[0].eqs).toEqual(expect.arrayContaining([['user_id', USER], ['id', 'exec-1']]));
    expect(calls[0].order).toBe('created_at');
  });

  it('R-5 filters on user_id when listing one agent, with the limit', async () => {
    const { client, calls } = mockClient({ data: [], error: null });

    await new ExecutionRepository(client).findForStatusQuery({ userId: USER, agentId: AGENT, limit: 5 });

    expect(calls[0].eqs).toEqual(expect.arrayContaining([['user_id', USER], ['agent_id', AGENT]]));
    expect(calls[0].limit).toBe(5);
    // The narrow status column list, not `*`.
    expect(calls[0].select).toContain('retry_count');
    expect(calls[0].select).not.toBe('*');
  });

  it.each([
    ['neither id', { userId: USER }],
    ['no user', { userId: '', agentId: AGENT }],
  ])('R-6 with %s returns [] and runs no query', async (_what, options) => {
    const { client, from } = mockClient({ data: [{ id: 'someone-elses' }], error: null });

    const result = await new ExecutionRepository(client).findForStatusQuery(options);

    expect(result).toEqual({ data: [], error: null });
    expect(from).not.toHaveBeenCalled();
  });

  it('R-7 returns { data: null, error } on a DB error', async () => {
    const { client } = mockClient({ data: null, error: DB_ERROR });

    expect(await new ExecutionRepository(client).findForStatusQuery({ userId: USER, agentId: AGENT })).toEqual({
      data: null,
      error: DB_ERROR,
    });
  });
});
