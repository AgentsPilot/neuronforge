/**
 * Identity lock for GET /api/agents (identity sweep B1, row 1).
 *
 * The route used to take the caller's id from an `x-user-id` request header and
 * list that user's agents through a service-role repository. It now takes the
 * caller from the session only. These cases pin that:
 *   - no session → 401, and the repository is never reached;
 *   - a header or query id naming someone else is ignored, never used or logged;
 *   - a malformed query is a 400, and no raw error text leaves outside development.
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, `@/lib/supabaseServer`), so nothing here reaches the network.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindAllByUser = jest.fn();
jest.mock('@/lib/repositories', () => ({
  agentRepository: { findAllByUser: (...args: unknown[]) => mockFindAllByUser(...args) },
}));

// Never touched by this route; mocked so no real client can ever be built.
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {}, createServerSupabaseClient: () => ({}) }));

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

import { GET } from '@/app/api/agents/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const get = (query = '', headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost/api/agents${query}`, { method: 'GET', headers });

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  mockLogCalls.length = 0;
  mockFindAllByUser.mockResolvedValue({ data: [{ id: 'agent-1', user_id: SESSION_USER_ID }], error: null });
});

afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_ENV;
});

describe('GET /api/agents: identity is the session user', () => {
  it('T1: 401s with no session even when x-user-id names another user, and never lists', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(get('', { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindAllByUser).not.toHaveBeenCalled();
  });

  it('T2: 401s with no session before the query is validated', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(get('?status=not-a-status&user_id=' + OTHER_USER_ID));

    expect(res.status).toBe(401);
    expect(mockFindAllByUser).not.toHaveBeenCalled();
  });

  it('T3: lists the session user even when the header and query name someone else', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(get(`?user_id=${OTHER_USER_ID}`, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    expect(mockFindAllByUser).toHaveBeenCalledTimes(1);
    expect(mockFindAllByUser.mock.calls[0][0]).toBe(SESSION_USER_ID);
    expect(JSON.stringify(mockFindAllByUser.mock.calls)).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T4: happy path keeps the success shape and passes the parsed filters', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(get('?status=active&includeInactive=true'));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['agents', 'success']);
    expect(body).toEqual({ success: true, agents: [{ id: 'agent-1', user_id: SESSION_USER_ID }] });
    expect(mockFindAllByUser).toHaveBeenCalledWith(SESSION_USER_ID, { status: 'active', includeInactive: true });
  });

  it('T4: absent flags default (no status, includeInactive false)', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    await GET(get());

    expect(mockFindAllByUser).toHaveBeenCalledWith(SESSION_USER_ID, { status: undefined, includeInactive: false });
  });

  it('T7: an unknown status is a 400 and nothing is listed', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(get('?status=not-a-status'));

    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
    expect(mockFindAllByUser).not.toHaveBeenCalled();
  });

  it('T8: a repository error is a 500 with no raw text outside development', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindAllByUser.mockResolvedValue({ data: null, error: new Error('relation secret_internal does not exist') });

    const res = await GET(get());

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret_internal');
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Failed to fetch agents' });
  });

  it('C-1: a getUser that throws becomes the generic 500 inside the try', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    mockGetUser.mockRejectedValue(new Error('auth server exploded'));

    const res = await GET(get());

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'Internal server error' });
    expect(mockFindAllByUser).not.toHaveBeenCalled();
  });
});
