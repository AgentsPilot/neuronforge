/**
 * Identity lock for GET /api/agents/[id]/executions (identity sweep B1, row 3).
 *
 * The route used to take the caller's id from an `x-user-id` header. It now
 * takes the caller from the session and returns run records only for an agent
 * the session user owns. A not-owned agent is a 404 and no run, metrics or token
 * read happens. Token usage now comes through the repository (T9).
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, `@/lib/supabaseServer`), so nothing here reaches the network.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
const mockFindByAgentId = jest.fn();
const mockGetTokenUsage = jest.fn();
jest.mock('@/lib/repositories', () => ({
  AgentRepository: jest.fn().mockImplementation(() => ({
    findById: (...args: unknown[]) => mockFindById(...args),
  })),
  ExecutionRepository: jest.fn().mockImplementation(() => ({
    findByAgentId: (...args: unknown[]) => mockFindByAgentId(...args),
    getTokenUsageByExecutionIds: (...args: unknown[]) => mockGetTokenUsage(...args),
  })),
}));

/** Every `from(table)` chain, with each method call recorded in order. */
const mockFromCalls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
const mockTableResults: Record<string, unknown> = {};
const mockClient = {
  from: (table: string) => {
    const rec = { table, ops: [] as Array<[string, unknown[]]> };
    mockFromCalls.push(rec);
    const chain: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            const result = mockTableResults[table] ?? { data: null, error: null };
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
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: mockClient,
  createServerSupabaseClient: () => mockClient,
}));

const mockLogCalls: unknown[][] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => ({
    info: (...a: unknown[]) => mockLogCalls.push(a),
    warn: (...a: unknown[]) => mockLogCalls.push(a),
    error: (...a: unknown[]) => mockLogCalls.push(a),
    debug: (...a: unknown[]) => mockLogCalls.push(a),
    child: (bindings: unknown) => {
      mockLogCalls.push(['child', bindings]);
      return make();
    },
  });
  return { createLogger: () => make() };
});

import { NextRequest } from 'next/server';

import { GET } from '@/app/api/agents/[id]/executions/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const get = (id: string, query = '', headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/executions${query}`, { method: 'GET', headers }),
  { params: Promise.resolve({ id }) },
] as const;

const EXECUTIONS = [
  { id: 'exec-1', agent_id: AGENT_ID, logs: {} },
  { id: 'exec-2', agent_id: AGENT_ID, logs: { tokensUsed: { total: 3, prompt: 1, completion: 2 } } },
];

const dataReads = () => [
  ...mockFindByAgentId.mock.calls,
  ...mockGetTokenUsage.mock.calls,
  ...mockFromCalls,
];

beforeEach(() => {
  jest.clearAllMocks();
  mockFromCalls.length = 0;
  mockLogCalls.length = 0;
  mockTableResults.execution_metrics = {
    data: [{ execution_id: 'exec-1', total_items: 4, time_saved_seconds: 60, manual_time_per_item_seconds: 15 }],
    error: null,
  };
  mockFindById.mockResolvedValue({ data: { id: AGENT_ID, user_id: SESSION_USER_ID }, error: null });
  mockFindByAgentId.mockResolvedValue({ data: EXECUTIONS, error: null });
  mockGetTokenUsage.mockResolvedValue({
    data: [{ id: 't-1', execution_id: 'exec-1', input_tokens: 10, output_tokens: 5, activity_type: 'execution' }],
    error: null,
  });
});

describe('GET /api/agents/[id]/executions: identity is the session user', () => {
  it('T1: 401s with no session even when x-user-id names another user, and never reads', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get(AGENT_ID, '', { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(dataReads()).toHaveLength(0);
  });

  it('T2: 401s with no session before the id or query is validated', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get('not-a-uuid', '?limit=banana'));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('T3 + T4: returns the session user’s agent’s runs, ignoring the header and query id', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, `?user_id=${OTHER_USER_ID}`, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['executions', 'success']);
    expect(body.executions).toHaveLength(2);
    // execution_metrics enrichment is unchanged
    expect(body.executions[0].logs.metrics).toEqual({
      total_items: 4,
      time_saved_seconds: 60,
      manual_time_per_item_seconds: 15,
    });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockFindByAgentId).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(JSON.stringify([mockFindById.mock.calls, dataReads()])).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T4: limit still slices the result', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, '?limit=1'));

    expect(res.status).toBe(200);
    expect((await res.json()).executions).toHaveLength(1);
  });

  it('T5: an agent the session user does not own is a 404, and no run, metrics or token read happens', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await GET(...get(AGENT_ID, '?includeTokens=true'));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(dataReads()).toHaveLength(0);
  });

  it('T6: a non-UUID id is a 400 and nothing is read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(dataReads()).toHaveLength(0);
  });

  it.each(['banana', '0', '-1', '1.5', '1001'])('T7: limit=%s is a 400 and nothing is read', async limit => {
    const original = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    let res: Response;
    try {
      res = await GET(...get(AGENT_ID, `?limit=${limit}`));
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = original;
    }

    expect(res.status).toBe(400);
    // Outside development the body names the problem and carries no `details`.
    expect(await res.json()).toEqual({ success: false, error: 'Invalid query parameters' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(dataReads()).toHaveLength(0);
  });

  it('T9: token usage comes through the repository, never a direct token_usage read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, '?includeTokens=true'));

    expect(res.status).toBe(200);
    const body = await res.json();
    // Only exec-1 lacked complete token data, so only it is looked up and enriched.
    expect(mockGetTokenUsage).toHaveBeenCalledWith(['exec-1'], SESSION_USER_ID);
    expect(mockFromCalls.map(c => c.table)).not.toContain('token_usage');
    expect(body.executions[0].logs.tokensUsed).toMatchObject({ prompt: 10, completion: 5, total: 15 });
    expect(body.executions[1].logs.tokensUsed).toEqual({ total: 3, prompt: 1, completion: 2 });
  });

  it('T9: includeTokens=false skips the token lookup', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    await GET(...get(AGENT_ID, '?includeTokens=false'));

    expect(mockGetTokenUsage).not.toHaveBeenCalled();
  });
});
