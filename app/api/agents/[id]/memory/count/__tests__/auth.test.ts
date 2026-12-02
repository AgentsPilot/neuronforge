/**
 * Identity lock for GET /api/agents/[id]/memory/count (identity sweep B1, row 5).
 *
 * The route used to take the caller's id from an `x-user-id` header. It now
 * takes the caller from the session and counts memories only for an agent the
 * session user owns. A not-owned agent is a 404 and the count never runs.
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, `@/lib/supabaseServer`), so nothing here reaches the network.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
jest.mock('@/lib/repositories', () => ({
  agentRepository: { findById: (...args: unknown[]) => mockFindById(...args) },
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

import { GET } from '@/app/api/agents/[id]/memory/count/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const get = (id: string, headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/memory/count`, { method: 'GET', headers }),
  { params: Promise.resolve({ id }) },
] as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockFromCalls.length = 0;
  mockLogCalls.length = 0;
  mockTableResults.agent_memories = { count: 7, error: null };
  mockFindById.mockResolvedValue({ data: { id: AGENT_ID, user_id: SESSION_USER_ID }, error: null });
});

describe('GET /api/agents/[id]/memory/count: identity is the session user', () => {
  it('T1: 401s with no session even when x-user-id names another user, and never reads', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockFromCalls).toHaveLength(0);
  });

  it('T2: 401s with no session before the id is validated', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('T3 + T4: counts for the session user’s agent, ignoring the header', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, count: 7 });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockFromCalls.map(c => c.table)).toEqual(['agent_memories']);
    expect(mockFromCalls[0].ops).toContainEqual(['eq', ['agent_id', AGENT_ID]]);
    expect(JSON.stringify([mockFindById.mock.calls, mockFromCalls])).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T5: an agent the session user does not own is a 404, and the count never runs', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await GET(...get(AGENT_ID));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockFromCalls).toHaveLength(0);
  });

  it('T6: a non-UUID id is a 400 and nothing is read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockFromCalls).toHaveLength(0);
  });
});
