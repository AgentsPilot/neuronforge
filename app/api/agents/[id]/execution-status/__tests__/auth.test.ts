/**
 * Session lock for GET /api/agents/[id]/execution-status (identity sweep B1, U-2).
 *
 * The handler had no session check. It now requires a session, checks that the
 * session user owns the agent before any run-record read, and no longer returns
 * the extra `debug` block (SA C-9).
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, the execution helpers, `@/lib/supabaseServer`), so nothing here
 * reaches the network.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
jest.mock('@/lib/repositories', () => ({
  agentRepository: { findById: (...args: unknown[]) => mockFindById(...args) },
}));

const mockGetRunning = jest.fn();
const mockGetLatest = jest.fn();
jest.mock('@/lib/database/executionHelpers', () => ({
  getRunningExecutions: (...args: unknown[]) => mockGetRunning(...args),
  getLatestExecution: (...args: unknown[]) => mockGetLatest(...args),
}));

// Not used by the route any more; mocked so no real client can ever be built.
const mockFrom = jest.fn();
jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: (...a: unknown[]) => mockFrom(...a) },
  createServerSupabaseClient: () => ({ from: (...a: unknown[]) => mockFrom(...a) }),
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

import { GET } from '@/app/api/agents/[id]/execution-status/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const get = (id: string, headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/execution-status`, { method: 'GET', headers }),
  { params: Promise.resolve({ id }) },
] as const;

const runReads = () => [...mockGetRunning.mock.calls, ...mockGetLatest.mock.calls, ...mockFrom.mock.calls];

beforeEach(() => {
  jest.clearAllMocks();
  mockLogCalls.length = 0;
  mockFindById.mockResolvedValue({
    data: { id: AGENT_ID, user_id: SESSION_USER_ID, mode: 'on_demand', status: 'active', schedule_cron: null },
    error: null,
  });
  mockGetRunning.mockResolvedValue({ data: [{ id: 'exec-1', status: 'running' }], error: null });
  mockGetLatest.mockResolvedValue({ data: { id: 'exec-1', status: 'running' }, error: null });
});

describe('GET /api/agents/[id]/execution-status: requires the owner’s session', () => {
  it('T1: 401s with no session even when x-user-id names another user, and reads no run records', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(runReads()).toHaveLength(0);
  });

  it('T2: 401s with no session before the id is validated, and reads nothing', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(runReads()).toHaveLength(0);
  });

  it('T3 + T4: reports status for the session user’s agent, without the debug block', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual([
      'agentMode',
      'agentStatus',
      'isRunning',
      'latestExecution',
      'nextRun',
      'nextRunFormatted',
      'runningExecutions',
      'success',
    ]);
    expect(body).toMatchObject({
      success: true,
      isRunning: true,
      agentMode: 'on_demand',
      agentStatus: 'active',
      nextRun: null,
      nextRunFormatted: 'On demand',
    });
    expect(body.debug).toBeUndefined();
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(mockGetRunning).toHaveBeenCalledWith(AGENT_ID);
    expect(mockGetLatest).toHaveBeenCalledWith(AGENT_ID);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T5: an agent the session user does not own is a 404, and no run record is read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await GET(...get(AGENT_ID));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(runReads()).toHaveLength(0);
  });

  it('T6: a non-UUID id is a 400 and nothing is read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(runReads()).toHaveLength(0);
  });

  it('a thrown error is a 500 with no raw text outside development', async () => {
    const original = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    try {
      mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
      mockGetRunning.mockRejectedValue(new Error('connection secret_internal'));

      const res = await GET(...get(AGENT_ID));

      expect(res.status).toBe(500);
      const text = await res.text();
      expect(text).not.toContain('secret_internal');
      expect(JSON.parse(text)).toEqual({ success: false, error: 'Internal server error' });
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = original;
    }
  });
});
