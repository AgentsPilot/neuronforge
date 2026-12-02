/**
 * Identity lock for POST /api/agents/[id]/status (identity sweep B1, row 7).
 *
 * The route used to take the caller's id from an `x-user-id` header and pause or
 * activate the agent through a service-role repository. It now takes the caller
 * from the session, validates the body with Zod, pre-checks ownership, and only
 * then updates. A not-owned agent is a 404 and nothing is written.
 *
 * This route imports `@/lib/repositories/AgentRepository` directly (not the
 * index), so that is the specifier mocked here (SA C-3).
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
const mockPause = jest.fn();
const mockActivate = jest.fn();
jest.mock('@/lib/repositories/AgentRepository', () => ({
  AgentRepository: jest.fn().mockImplementation(() => ({
    findById: (...args: unknown[]) => mockFindById(...args),
    pause: (...args: unknown[]) => mockPause(...args),
    activate: (...args: unknown[]) => mockActivate(...args),
  })),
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

import { POST } from '@/app/api/agents/[id]/status/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const post = (id: string, body: string, headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  }),
  { params: Promise.resolve({ id }) },
] as const;

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  mockLogCalls.length = 0;
  mockFindById.mockResolvedValue({ data: { id: AGENT_ID, user_id: SESSION_USER_ID, status: 'active' }, error: null });
  mockPause.mockResolvedValue({ data: { id: AGENT_ID, status: 'inactive' }, error: null });
  mockActivate.mockResolvedValue({ data: { id: AGENT_ID, status: 'active' }, error: null });
});

afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_ENV;
});

const writes = () => [...mockPause.mock.calls, ...mockActivate.mock.calls];

describe('POST /api/agents/[id]/status: identity is the session user', () => {
  it('T1: 401s with no session even when the header and body name another user, and never reads or writes', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(
      ...post(AGENT_ID, JSON.stringify({ status: 'inactive', userId: OTHER_USER_ID }), { 'x-user-id': OTHER_USER_ID })
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it('T2: 401s with no session before a non-JSON body or a bad id is parsed', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(...post('not-a-uuid', '{not json'));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('T3 + T4: pauses as the session user even when the header and body name someone else', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(
      ...post(AGENT_ID, JSON.stringify({ status: 'inactive', userId: OTHER_USER_ID, user_id: OTHER_USER_ID }), {
        'x-user-id': OTHER_USER_ID,
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['agent', 'success']);
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockPause).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockActivate).not.toHaveBeenCalled();
    expect(JSON.stringify([mockFindById.mock.calls, writes()])).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T4: activate goes through activate(agentId, session user)', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(...post(AGENT_ID, JSON.stringify({ status: 'active' })));

    expect(res.status).toBe(200);
    expect(mockActivate).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
  });

  it('T5: an agent the session user does not own is a 404, and nothing is written', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await POST(...post(AGENT_ID, JSON.stringify({ status: 'inactive' })));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(writes()).toHaveLength(0);
  });

  it('T6: a non-UUID id is a 400 and the repository is never called', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(...post('not-a-uuid', JSON.stringify({ status: 'inactive' })));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it.each([
    ['an unknown status', JSON.stringify({ status: 'deleted' })],
    ['a missing status', JSON.stringify({})],
    ['a body that is not JSON', '{not json'],
  ])('T7: %s is a 400 and nothing is read or written', async (_label, body) => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(...post(AGENT_ID, body));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Invalid status. Must be "active" or "inactive"' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it('T8: an update error is a 500 with no raw text outside development', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockPause.mockResolvedValue({ data: null, error: new Error('Invalid status transition: secret_internal') });

    const res = await POST(...post(AGENT_ID, JSON.stringify({ status: 'inactive' })));

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret_internal');
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Failed to update status' });
  });
});
