/**
 * Identity lock for POST /api/agents/[id]/duplicate (identity sweep B1, row 2).
 *
 * The route used to take the caller's id from an `x-user-id` header and insert a
 * copy through a service-role repository. It now takes the caller from the
 * session, pre-checks that the session user owns the agent, and only then
 * duplicates. A not-owned agent is a 404 and nothing is written.
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, `@/lib/supabaseServer`), so nothing here reaches the network.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
const mockDuplicate = jest.fn();
jest.mock('@/lib/repositories', () => ({
  agentRepository: {
    findById: (...args: unknown[]) => mockFindById(...args),
    duplicate: (...args: unknown[]) => mockDuplicate(...args),
  },
}));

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

import { POST } from '@/app/api/agents/[id]/duplicate/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const post = (id: string, headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/duplicate`, { method: 'POST', headers }),
  { params: Promise.resolve({ id }) },
] as const;

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  mockLogCalls.length = 0;
  mockFindById.mockResolvedValue({ data: { id: AGENT_ID, user_id: SESSION_USER_ID }, error: null });
  mockDuplicate.mockResolvedValue({
    data: { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', agent_name: 'A (Copy)', user_id: SESSION_USER_ID },
    error: null,
  });
});

afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_ENV;
});

describe('POST /api/agents/[id]/duplicate: identity is the session user', () => {
  it('T1: 401s with no session even when x-user-id names another user, and never reads or writes', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(...post(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockDuplicate).not.toHaveBeenCalled();
  });

  it('T2: 401s with no session before the id is validated', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(...post('not-a-uuid'));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('T3 + T4: duplicates as the session user even when the header names someone else', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(...post(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['agent', 'success']);
    expect(body.success).toBe(true);
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockDuplicate).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(JSON.stringify([mockFindById.mock.calls, mockDuplicate.mock.calls])).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T5: an agent the session user does not own is a 404, and nothing is written', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await POST(...post(AGENT_ID));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockDuplicate).not.toHaveBeenCalled();
  });

  it('T6: a non-UUID id is a 400 and the repository is never called', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(...post('not-a-uuid'));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockDuplicate).not.toHaveBeenCalled();
  });

  it('T8: a duplicate error is a 500 with no raw text outside development', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockDuplicate.mockResolvedValue({ data: null, error: new Error('duplicate key secret_internal') });

    const res = await POST(...post(AGENT_ID));

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret_internal');
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Failed to duplicate agent' });
  });
});
