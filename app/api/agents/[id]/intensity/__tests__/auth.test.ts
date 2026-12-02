/**
 * Identity lock for GET /api/agents/[id]/intensity (identity sweep B1, row 4).
 *
 * The route used to take the caller's id from an `x-user-id` header, read the
 * agent by id alone and compare owners in code, and on a first view insert a
 * metrics row with the header's id as `user_id`. It now takes the caller from
 * the session, checks ownership with `findById(agentId, user.id)` before any
 * other read, and writes identity only from the session user and the checked
 * agent (SA C-2, C-4).
 *
 * Every seam is mocked (`@/lib/auth`, the exact repository specifier the route
 * imports, `@/lib/supabaseServer`, the two config services), so nothing here
 * reaches the network.
 */

import { DEFAULT_INTENSITY_METRICS } from '@/lib/types/intensity';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFindById = jest.fn();
jest.mock('@/lib/repositories', () => ({
  agentRepository: { findById: (...args: unknown[]) => mockFindById(...args) },
}));

const mockConfigCalls: string[] = [];
jest.mock('@/lib/services/AISConfigService', () => ({
  AISConfigService: {
    getExecutionWeights: async () => {
      mockConfigCalls.push('getExecutionWeights');
      return { tokens: 0.3, execution: 0.25, plugins: 0.2, workflow: 0.15, memory: 0.1 };
    },
    getCreationWeights: async () => {
      mockConfigCalls.push('getCreationWeights');
      return { workflow: 0.5, plugins: 0.3, io_schema: 0.2 };
    },
    getRanges: async () => {
      mockConfigCalls.push('getRanges');
      const r = { min: 0, max: 10 };
      return { creation_workflow_steps: r, creation_plugins: r, creation_io_fields: r };
    },
    normalize: (v: number) => v,
  },
}));
jest.mock('@/lib/services/SystemConfigService', () => ({
  SystemConfigService: {
    getRoutingConfig: async () => {
      mockConfigCalls.push('getRoutingConfig');
      return { lowThreshold: 3.9, mediumThreshold: 6.9, anthropicEnabled: true };
    },
  },
}));

/** Every `from(table)` chain, with each method call recorded in order. */
const mockFromCalls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
/** Per table, the result of each successive chain (the last one repeats). */
const mockTableResults: Record<string, unknown[]> = {};
const mockClient = {
  from: (table: string) => {
    const rec = { table, ops: [] as Array<[string, unknown[]]> };
    mockFromCalls.push(rec);
    const queue = mockTableResults[table] ?? [{ data: null, error: null }];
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

import { GET } from '@/app/api/agents/[id]/intensity/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AGENT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const get = (id: string, headers: Record<string, string> = {}) => [
  new NextRequest(`http://localhost/api/agents/${id}/intensity`, { method: 'GET', headers }),
  { params: Promise.resolve({ id }) },
] as const;

const AGENT = {
  id: AGENT_ID,
  user_id: SESSION_USER_ID,
  workflow_steps: [{}, {}],
  connected_plugins: ['a'],
  input_schema: [],
  output_schema: [],
  trigger_conditions: {},
};

const METRICS = { ...DEFAULT_INTENSITY_METRICS, agent_id: AGENT_ID, user_id: SESSION_USER_ID };

beforeEach(() => {
  jest.clearAllMocks();
  mockFromCalls.length = 0;
  mockLogCalls.length = 0;
  mockConfigCalls.length = 0;
  for (const key of Object.keys(mockTableResults)) delete mockTableResults[key];
  mockTableResults.agent_intensity_metrics = [{ data: METRICS, error: null }];
  mockTableResults.token_usage = [{ data: [{ input_tokens: 100, output_tokens: 50 }], error: null }];
  mockFindById.mockResolvedValue({ data: AGENT, error: null });
});

const insertsInto = (table: string) =>
  mockFromCalls.filter(c => c.table === table).flatMap(c => c.ops.filter(([op]) => op === 'insert'));

describe('GET /api/agents/[id]/intensity: identity is the session user', () => {
  it('T1: 401s with no session even when x-user-id names another user, and never reads', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockFromCalls).toHaveLength(0);
    expect(mockConfigCalls).toHaveLength(0);
  });

  it('T2: 401s with no session before the id is validated', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(401);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('T3 + T4: builds the session user’s breakdown, un-enveloped, ignoring the header', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    const body = await res.json();
    // The success shape is the bare breakdown plus routing_config, no envelope.
    expect(body.success).toBeUndefined();
    expect(body.routing_config).toEqual({ lowThreshold: 3.9, mediumThreshold: 6.9, anthropicEnabled: true });
    expect(body).toHaveProperty('combined_score');
    expect(body).toHaveProperty('creation_components');
    expect(body).toHaveProperty('execution_components');
    expect(body.details.token_stats.total_tokens_creation).toBe(150);
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    expect(insertsInto('agent_intensity_metrics')).toHaveLength(0);
    expect(JSON.stringify([mockFindById.mock.calls, mockFromCalls])).not.toContain(OTHER_USER_ID);
    expect(JSON.stringify(mockLogCalls)).not.toContain(OTHER_USER_ID);
  });

  it('T5: an agent the session user does not own is a 404; no metrics, token or config read, no insert', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockFindById.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });

    const res = await GET(...get(AGENT_ID));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Agent not found' });
    expect(mockFindById).toHaveBeenCalledWith(AGENT_ID, SESSION_USER_ID);
    const tables = mockFromCalls.map(c => c.table);
    expect(tables).not.toContain('agent_intensity_metrics');
    expect(tables).not.toContain('token_usage');
    expect(mockFromCalls).toHaveLength(0);
    expect(mockConfigCalls).toHaveLength(0);
  });

  it('T6: a non-UUID id is a 400 and nothing is read', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await GET(...get('not-a-uuid'));

    expect(res.status).toBe(400);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockFromCalls).toHaveLength(0);
  });

  it('T10: with no metrics row, the insert is the defaults plus the checked agent id and the session user', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockTableResults.agent_intensity_metrics = [
      { data: null, error: { code: 'PGRST116', message: 'no rows' } }, // the select
      { data: METRICS, error: null }, // the insert
    ];

    const res = await GET(...get(AGENT_ID, { 'x-user-id': OTHER_USER_ID }));

    expect(res.status).toBe(200);
    const inserts = insertsInto('agent_intensity_metrics');
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toEqual([{ ...DEFAULT_INTENSITY_METRICS, agent_id: AGENT_ID, user_id: SESSION_USER_ID }]);
    expect(JSON.stringify(inserts)).not.toContain(OTHER_USER_ID);
  });

  it('T10: the agent_id written is the checked row’s id, not the request’s', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    // The repository returns the canonical row; the route must use its id.
    const CHECKED_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    mockFindById.mockResolvedValue({ data: { ...AGENT, id: CHECKED_ID }, error: null });
    mockTableResults.agent_intensity_metrics = [
      { data: null, error: { code: 'PGRST116', message: 'no rows' } },
      { data: METRICS, error: null },
    ];

    await GET(...get(AGENT_ID));

    const inserts = insertsInto('agent_intensity_metrics');
    expect((inserts[0][1] as Array<Record<string, unknown>>)[0].agent_id).toBe(CHECKED_ID);
  });

  it('a failed metrics insert is a 500 in the standard envelope', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockTableResults.agent_intensity_metrics = [
      { data: null, error: { code: 'PGRST116', message: 'no rows' } },
      { data: null, error: { message: 'insert failed secret_internal' } },
    ];

    const res = await GET(...get(AGENT_ID));

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret_internal');
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Unable to initialize intensity metrics' });
  });
});
