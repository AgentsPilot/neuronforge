/**
 * X-6: every `ExecutionRepository` read and write is scoped to the caller.
 *
 * `findByAgentId`, `findById`, `getTokenUsageByExecutionIds` and `updateLogs`
 * used to filter on the agent or execution id alone. The executions route
 * calls them with the service role, where RLS does not apply, so the route's
 * ownership check was the only thing between a caller and another user's
 * rows. They now take the caller's user id and filter on it (CLAUDE.md
 * rule 4). `countByAgentId` and `findRecentByAgentId` had no callers and are
 * removed rather than scoped.
 *
 * Pinned here:
 *   O-1  findByAgentId filters on agent and user.
 *   O-2  findById filters on id and user.
 *   O-3  getTokenUsageByExecutionIds filters on the ids and user.
 *   O-4  getTokenUsageMapByExecutionIds passes the user through.
 *   O-5  updateLogs updates only the caller's row.
 *   O-6  each of them refuses an empty user id without a query.
 *   O-7  the unscoped helpers are gone.
 *   O-8  source scan, per query: every `.from(` names one of the two tables
 *        as a literal, and its statement filters on user_id, so a new
 *        unscoped query goes red however its method is declared.
 *
 * The Supabase client is a chain-recording mock, so nothing reaches the network.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ExecutionRepository } from '@/lib/repositories/ExecutionRepository';
import { stripComments } from '@/tests/helpers/source-scan';

interface Call {
  table: string;
  op?: 'select' | 'update';
  patch?: Record<string, unknown>;
  eqs: Array<[string, unknown]>;
  ins: Array<[string, unknown[]]>;
}

type Result = { data: unknown; error: unknown };

function mockClient(result: Result) {
  const calls: Call[] = [];
  let current: Call;

  const builder: Record<string, unknown> = {
    select: jest.fn(() => { current.op = current.op ?? 'select'; return builder; }),
    update: jest.fn((patch: Record<string, unknown>) => { current.op = 'update'; current.patch = patch; return builder; }),
    eq: jest.fn((col: string, val: unknown) => { current.eqs.push([col, val]); return builder; }),
    neq: jest.fn(() => builder),
    in: jest.fn((col: string, vals: unknown[]) => { current.ins.push([col, vals]); return builder; }),
    order: jest.fn(() => builder),
    limit: jest.fn(() => builder),
    range: jest.fn(() => builder),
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
const EXEC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('ExecutionRepository: owner scope (X-6)', () => {
  it('O-1 findByAgentId filters on agent and user', async () => {
    const { client, calls } = mockClient({ data: [], error: null });
    const res = await new ExecutionRepository(client).findByAgentId(AGENT, USER);

    expect(res.error).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('agent_executions');
    expect(calls[0].eqs).toEqual(expect.arrayContaining([['agent_id', AGENT], ['user_id', USER]]));
  });

  it('O-2 findById filters on id and user', async () => {
    const { client, calls } = mockClient({ data: { id: EXEC }, error: null });
    await new ExecutionRepository(client).findById(EXEC, USER);

    expect(calls[0].table).toBe('agent_executions');
    expect(calls[0].eqs).toEqual(expect.arrayContaining([['id', EXEC], ['user_id', USER]]));
  });

  it('O-3 getTokenUsageByExecutionIds filters on the ids and user', async () => {
    const { client, calls } = mockClient({ data: [], error: null });
    await new ExecutionRepository(client).getTokenUsageByExecutionIds([EXEC], USER);

    expect(calls[0].table).toBe('token_usage');
    expect(calls[0].ins).toEqual([['execution_id', [EXEC]]]);
    expect(calls[0].eqs).toEqual([['user_id', USER]]);
  });

  it('O-4 getTokenUsageMapByExecutionIds passes the user through', async () => {
    const row = { id: 't1', execution_id: EXEC, input_tokens: 1, output_tokens: 2, activity_type: 'x' };
    const { client, calls } = mockClient({ data: [row], error: null });
    const res = await new ExecutionRepository(client).getTokenUsageMapByExecutionIds([EXEC], USER);

    expect(calls[0].eqs).toEqual([['user_id', USER]]);
    expect(res.data?.get(EXEC)).toEqual([row]);
  });

  it('O-5 updateLogs updates only the caller\'s row', async () => {
    const { client, calls } = mockClient({ data: { id: EXEC }, error: null });
    const patch = { logs: { success: true } } as never;
    await new ExecutionRepository(client).updateLogs(EXEC, USER, patch);

    expect(calls[0].op).toBe('update');
    expect(calls[0].patch).toBe(patch);
    expect(calls[0].eqs).toEqual(expect.arrayContaining([['id', EXEC], ['user_id', USER]]));
  });

  describe('O-6 an empty user id is refused without a query', () => {
    const cases: Array<[string, (r: ExecutionRepository) => Promise<{ data: unknown; error: Error | null }>]> = [
      ['findByAgentId', (r) => r.findByAgentId(AGENT, '')],
      ['findById', (r) => r.findById(EXEC, '')],
      ['getTokenUsageByExecutionIds', (r) => r.getTokenUsageByExecutionIds([EXEC], '')],
      ['getTokenUsageMapByExecutionIds', (r) => r.getTokenUsageMapByExecutionIds([EXEC], '')],
      ['updateLogs', (r) => r.updateLogs(EXEC, '', { logs: {} } as never)],
    ];

    it.each(cases)('%s', async (_name, call) => {
      const { client, from } = mockClient({ data: [{ id: 'leak' }], error: null });
      const res = await call(new ExecutionRepository(client));

      expect(from).not.toHaveBeenCalled();
      expect(res.data).toBeNull();
      expect(res.error).toBeInstanceOf(Error);
    });
  });

  it('O-7 the unscoped helpers are gone', () => {
    const proto = ExecutionRepository.prototype as unknown as Record<string, unknown>;
    expect(proto.countByAgentId).toBeUndefined();
    expect(proto.findRecentByAgentId).toBeUndefined();
  });

  it('O-8 every query in the file names user_id in its own statement', () => {
    const file = path.join(process.cwd(), 'lib', 'repositories', 'ExecutionRepository.ts');
    const code = stripComments(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));

    // Checked per query, not per method, so the way a method is declared
    // (private, static, no async) and a second query inside an already scoped
    // method both make no difference (SA finding 1).
    // `Array.from(` and `Buffer.from(` are not queries (QA E-5); every other
    // `.from(` is treated as one, so a client alias cannot hide a query.
    const queries = [...code.matchAll(/(?<!\b(?:Array|Buffer))\.from\(([^)]*)\)/g)];

    // Every table is named as a literal, so a query cannot hide behind a
    // variable, and only the two tables this repository owns are queried.
    for (const q of queries) {
      expect(q[1].trim()).toMatch(/^['"](agent_executions|token_usage)['"]$/);
    }

    // The statement runs from `.from(` to the next `;`. The owner filter must
    // be inside it: `.eq('user_id', …)` on a read or update, `user_id:` on an insert.
    const unscoped = queries
      .map((q) => {
        const end = code.indexOf(';', q.index);
        const statement = code.slice(q.index, end === -1 ? undefined : end);
        const line = code.slice(0, q.index).split('\n').length;
        return { line, scoped: /\.eq\(\s*['"]user_id['"]|\buser_id\s*:/.test(statement) };
      })
      .filter((s) => !s.scoped);
    expect(unscoped).toEqual([]);

    // The scan must see the queries it is meant to cover: one per method that
    // queries (findByAgentId, findById, getTokenUsageByExecutionIds, updateLogs,
    // create, findRunningByAgentId, findForStatusQuery).
    expect(queries.length).toBeGreaterThanOrEqual(7);
  });
});
