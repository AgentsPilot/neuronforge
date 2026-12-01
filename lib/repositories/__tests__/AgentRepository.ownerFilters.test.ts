/**
 * Unit tests pinning the owner filter on the `AgentRepository` methods that the
 * `/api/agents` routes rely on (identity sweep B1, SA finding F-1 / FU-10).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 *
 * Every `/api/agents/[id]` route checks ownership with
 * `agentRepository.findById(agentId, user.id)` and returns 404 when no row
 * comes back. The routes run on the service-role client, so RLS does not
 * back that check up. The `.eq('user_id', userId)` inside `findById` IS the
 * boundary.
 *
 * The route suites mock the repository, so none of them can see that filter.
 * In SA's code review, a mutation that deleted it left all 109 tests green.
 * Dropping it changes no shape and no status code: the query simply starts
 * returning other users' agents. So each filter is asserted by column and
 * value, not by "it returned a row".
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The Supabase client is mocked at its seam (the client handed to the
 * constructor), and `@/lib/supabaseServer` is mocked so no real client is
 * built. Nothing here reaches the network.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

import { AgentRepository } from '@/lib/repositories/AgentRepository';

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

type Op = [string, unknown[]];

/**
 * A client whose every `from(table)` chain records its method calls in order
 * and resolves, when awaited, to the next queued result for that table.
 */
function mockClient(results: Record<string, unknown[]>) {
  const chains: Array<{ table: string; ops: Op[] }> = [];

  const client = {
    from: (table: string) => {
      const rec = { table, ops: [] as Op[] };
      chains.push(rec);
      const queue = results[table] ?? [{ data: null, error: null }];
      const result = queue.length > 1 ? queue.shift() : queue[0];
      const chain: unknown = new Proxy(
        {},
        {
          get(_target, prop) {
            if (prop === 'then') {
              return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
                Promise.resolve(result).then(resolve, reject);
            }
            return (...args: unknown[]) => {
              rec.ops.push([String(prop), args]);
              return chain;
            };
          },
        }
      );
      return chain;
    },
  };

  return { client: client as unknown as SupabaseClient, chains };
}

const eqsOf = (ops: Op[]) => ops.filter(([op]) => op === 'eq').map(([, args]) => args);

describe('AgentRepository owner filters (the boundary of every /api/agents/[id] route)', () => {
  it('findById filters on BOTH the agent id and the owner', async () => {
    const { client, chains } = mockClient({
      agents: [{ data: { id: AGENT_ID, user_id: USER_ID, status: 'active' }, error: null }],
    });

    const { data, error } = await new AgentRepository(client).findById(AGENT_ID, USER_ID);

    expect(error).toBeNull();
    expect(data).toEqual({ id: AGENT_ID, user_id: USER_ID, status: 'active' });
    expect(chains).toHaveLength(1);
    expect(chains[0].table).toBe('agents');
    const eqs = eqsOf(chains[0].ops);
    expect(eqs).toContainEqual(['user_id', USER_ID]);
    expect(eqs).toContainEqual(['id', AGENT_ID]);
    // Soft-deleted agents stay hidden.
    expect(chains[0].ops).toContainEqual(['neq', ['status', 'deleted']]);
  });

  it('findById reports no row (and an error) when the filtered query finds none', async () => {
    const { client } = mockClient({
      agents: [{ data: null, error: { code: 'PGRST116', message: 'no rows' } }],
    });

    const { data, error } = await new AgentRepository(client).findById(AGENT_ID, USER_ID);

    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });

  it('findAllByUser filters on the owner', async () => {
    const { client, chains } = mockClient({
      agents: [{ data: [], error: null }],
    });

    await new AgentRepository(client).findAllByUser(USER_ID);

    const agentsChain = chains.find(c => c.table === 'agents')!;
    expect(eqsOf(agentsChain.ops)).toContainEqual(['user_id', USER_ID]);
  });

  it('updateStatus (via pause) reads and writes only the owner’s row', async () => {
    const row = { id: AGENT_ID, user_id: USER_ID, status: 'active' };
    const { client, chains } = mockClient({
      agents: [
        { data: row, error: null }, // the findById read
        { data: { ...row, status: 'inactive' }, error: null }, // the update
      ],
    });

    const { error } = await new AgentRepository(client).pause(AGENT_ID, USER_ID);

    expect(error).toBeNull();
    expect(chains).toHaveLength(2);
    for (const chain of chains) {
      const eqs = eqsOf(chain.ops);
      expect(eqs).toContainEqual(['id', AGENT_ID]);
      expect(eqs).toContainEqual(['user_id', USER_ID]);
    }
    expect(chains[1].ops.map(([op]) => op)).toContain('update');
  });

  it('duplicate reads only the owner’s row and writes the copy as that owner', async () => {
    const row = {
      id: AGENT_ID,
      user_id: USER_ID,
      status: 'active',
      agent_name: 'A',
      description: null,
      config: null,
      schedule_cron: null,
      timezone: null,
    };
    const { client, chains } = mockClient({
      agents: [
        { data: row, error: null }, // the findById read
        { data: { ...row, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', agent_name: 'A (Copy)' }, error: null },
      ],
    });

    const { error } = await new AgentRepository(client).duplicate(AGENT_ID, USER_ID);

    expect(error).toBeNull();
    const readEqs = eqsOf(chains[0].ops);
    expect(readEqs).toContainEqual(['id', AGENT_ID]);
    expect(readEqs).toContainEqual(['user_id', USER_ID]);
    const insert = chains[1].ops.find(([op]) => op === 'insert');
    expect(insert).toBeDefined();
    expect((insert![1][0] as Record<string, unknown>).user_id).toBe(USER_ID);
  });
});
