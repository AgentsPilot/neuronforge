/**
 * The QStash queue receiver after its hardening
 * (docs/workplans/process-queue-hardening-workplan.md, tests T-1 to T-21; T-9
 * was dropped with Option A).
 *
 * No network: the Supabase client is a filter-honouring in-memory fake, both
 * agent runners are spies, and the logger is a recording fake. The signature
 * wrapper is a pass-through for the behaviour tests and the REAL library for
 * the signature tests (T-10 to T-12), so those prove the real check.
 *
 * The route is re-imported for every test inside `jest.isolateModules`, so
 * each test sees the module-load behaviour of its own environment.
 */

import { createHash, createHmac } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { NextRequest } from 'next/server';

// ── Recording logger ────────────────────────────────────────────────────────

const mockLogCalls: Array<{ level: string; args: unknown[] }> = [];
const mockChildBindings: unknown[] = [];
jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {};
    for (const level of ['info', 'warn', 'error', 'debug']) {
      logger[level] = (...args: unknown[]) => {
        mockLogCalls.push({ level, args });
      };
    }
    logger.child = (bindings: unknown) => {
      mockChildBindings.push(bindings);
      return logger;
    };
    return logger;
  };
  return { createLogger: () => make() };
});

// ── Filter-honouring Supabase fake ──────────────────────────────────────────

type Row = Record<string, unknown>;
interface DbCall {
  table: string;
  op: 'select' | 'update' | 'insert' | 'rpc';
  filters: Record<string, unknown>;
  payload?: unknown;
  /** For an update: how many fixture rows every filter matched. */
  matched?: number;
}

const mockDb: {
  tables: Record<string, Row[]>;
  calls: DbCall[];
  agentLookupError: { message: string } | null;
} = { tables: {}, calls: [], agentLookupError: null };

function mockMatches(row: Row, filters: Record<string, unknown>): boolean {
  return Object.entries(filters).every(([k, v]) => row[k] === v);
}

function mockFrom(table: string) {
  const call: DbCall = { table, op: 'select', filters: {} };
  const rows = () => (mockDb.tables[table] ?? []).filter((r) => mockMatches(r, call.filters));
  const builder: Record<string, unknown> = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq: (column: string, value: unknown) => {
      call.filters[column] = value;
      return builder;
    },
    update: (payload: unknown) => {
      call.op = 'update';
      call.payload = payload;
      return builder;
    },
    insert: (payload: unknown) => {
      call.op = 'insert';
      call.payload = payload;
      mockDb.calls.push(call);
      return Promise.resolve({ error: null });
    },
    maybeSingle: () => {
      mockDb.calls.push(call);
      if (table === 'agents' && mockDb.agentLookupError) {
        return Promise.resolve({ data: null, error: mockDb.agentLookupError });
      }
      return Promise.resolve({ data: rows()[0] ?? null, error: null });
    },
    // An awaited update chain: `.update(...).eq(...).eq(...)`.
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      call.matched = rows().length;
      mockDb.calls.push(call);
      return Promise.resolve({ error: null }).then(resolve, reject);
    },
  };
  return builder;
}

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    from: (table: string) => mockFrom(table),
    rpc: (name: string, args: Record<string, unknown>) => {
      mockDb.calls.push({ table: `rpc:${name}`, op: 'rpc', filters: {}, payload: args });
      return Promise.resolve({ error: null });
    },
  }),
}));

// ── Runners ─────────────────────────────────────────────────────────────────

const mockRunLegacy = jest.fn();
const mockRunAgentKit = jest.fn();
jest.mock('@/lib/utils/runAgentWithContext', () => ({
  runAgentWithContext: (...a: unknown[]) => mockRunLegacy(...a),
}));
jest.mock('@/lib/agentkit/runAgentKit', () => ({
  runAgentKit: (...a: unknown[]) => mockRunAgentKit(...a),
}));

// ── Signature wrapper: pass-through, or the real library ────────────────────

const mockWrap = { real: false, wrapped: [] as unknown[] };
jest.mock('@upstash/qstash/nextjs', () => ({
  verifySignatureAppRouter: (handler: unknown, config?: unknown) => {
    if (mockWrap.real) {
      const actual = jest.requireActual('@upstash/qstash/nextjs') as {
        verifySignatureAppRouter: (h: unknown, c?: unknown) => unknown;
      };
      return actual.verifySignatureAppRouter(handler, config);
    }
    mockWrap.wrapped.push(handler);
    return handler;
  },
}));

// ── Fixtures ────────────────────────────────────────────────────────────────

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const AGENT_ID = '33333333-3333-4333-8333-333333333333';
const EXECUTION_ID = '44444444-4444-4444-8444-444444444444';

// Log-content sentinels (T-13). Kept apart from DETAIL_MARKER, which is
// expected inside `err` on the 500 path and is not a leak.
const LOG_SENTINELS = ['SENTINEL-PROMPT', 'SENTINEL-INPUT', 'SENTINEL-NAME', 'SENTINEL-USERPROMPT', 'SENTINEL-RESULT'];
const DETAIL_MARKER = 'DETAIL-MARKER-500';

const SIGNING_KEY = 'sig_test_current_key';
const NEXT_SIGNING_KEY = 'sig_test_next_key';
const URL_ = 'http://localhost/api/cron/process-queue';

function agentRow(overrides: Row = {}): Row {
  return {
    id: AGENT_ID,
    user_id: OWNER,
    status: 'active',
    agent_name: 'SENTINEL-NAME',
    user_prompt: 'SENTINEL-USERPROMPT',
    system_prompt: 'system',
    plugins_required: [],
    ...overrides,
  };
}

function job(overrides: Row = {}): Row {
  return {
    agent_id: AGENT_ID,
    user_id: OWNER,
    execution_id: EXECUTION_ID,
    execution_type: 'manual',
    override_user_prompt: 'SENTINEL-PROMPT',
    input_variables: { q: 'SENTINEL-INPUT' },
    ...overrides,
  };
}

type RouteModule = { POST: (req: NextRequest) => Promise<Response> };

function loadRoute(): RouteModule {
  let mod: RouteModule | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../route') as RouteModule;
  });
  if (!mod) throw new Error('route did not load');
  return mod;
}

function request(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
}

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return loadRoute().POST(request(JSON.stringify(body), headers));
}

const writes = () => mockDb.calls.filter((c) => c.op !== 'select');
const executionUpdates = () => mockDb.calls.filter((c) => c.table === 'agent_executions' && c.op === 'update');
const setEnv = (name: string, value: string | undefined) => {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[name];
  else env[name] = value;
};

const ORIGINAL_ENV = {
  NODE_ENV: process.env.NODE_ENV,
  QSTASH_CURRENT_SIGNING_KEY: process.env.QSTASH_CURRENT_SIGNING_KEY,
  QSTASH_NEXT_SIGNING_KEY: process.env.QSTASH_NEXT_SIGNING_KEY,
};

beforeEach(() => {
  mockLogCalls.length = 0;
  mockChildBindings.length = 0;
  mockDb.calls = [];
  mockDb.agentLookupError = null;
  mockDb.tables = {
    agents: [agentRow()],
    agent_executions: [{ id: EXECUTION_ID, user_id: OWNER }],
    agent_configurations: [{ agent_id: AGENT_ID, user_id: OWNER, input_values: { a: 'SENTINEL-INPUT' } }],
  };
  mockWrap.real = false;
  mockWrap.wrapped = [];
  mockRunLegacy.mockReset().mockResolvedValue({ send_status: '✅ Sent', message: 'SENTINEL-RESULT' });
  mockRunAgentKit.mockReset().mockResolvedValue({
    success: true,
    response: 'SENTINEL-RESULT',
    iterations: 1,
    toolCalls: [],
    tokensUsed: 1,
  });
  setEnv('QSTASH_CURRENT_SIGNING_KEY', SIGNING_KEY);
  setEnv('QSTASH_NEXT_SIGNING_KEY', NEXT_SIGNING_KEY);
});

afterEach(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) setEnv(k, v);
});

// ── Behaviour (pass-through wrapper) ────────────────────────────────────────

describe('POST /api/cron/process-queue: behaviour', () => {
  it('T-1 happy path, legacy runner: 200, the runner runs once as the owner, execution completed', async () => {
    const res = await post(job());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, executionId: EXECUTION_ID });
    expect(mockRunLegacy).toHaveBeenCalledTimes(1);
    expect(mockRunLegacy.mock.calls[0][0]).toMatchObject({ userId: OWNER, agent: expect.objectContaining({ id: AGENT_ID }) });
    expect(mockRunAgentKit).not.toHaveBeenCalled();
    const statuses = executionUpdates().map((c) => (c.payload as Row).status).filter(Boolean);
    expect(statuses).toEqual(['running', 'completed']);
    expect(mockWrap.wrapped).toHaveLength(1);
  });

  it('T-2 happy path, AgentKit: runAgentKit runs once as the owner; the configuration read is scoped to agent and owner', async () => {
    const res = await post(job({ use_agentkit: true }));
    expect(res.status).toBe(200);
    expect(mockRunAgentKit).toHaveBeenCalledTimes(1);
    expect(mockRunAgentKit.mock.calls[0][0]).toBe(OWNER);
    const configRead = mockDb.calls.find((c) => c.table === 'agent_configurations');
    expect(configRead?.filters).toEqual({ agent_id: AGENT_ID, user_id: OWNER });
  });

  it('T-3 an agent that is not the owner\'s is refused: 489 + non-retryable header, generic body, no runner, no write', async () => {
    mockDb.tables.agents = [agentRow({ user_id: OTHER_USER })];
    const res = await post(job());
    expect(res.status).toBe(489);
    expect(res.headers.get('Upstash-NonRetryable-Error')).toBe('true');
    expect(await res.json()).toEqual({ success: false, error: 'Job refused' });
    expect(mockRunLegacy).not.toHaveBeenCalled();
    expect(mockRunAgentKit).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    const lookup = mockDb.calls.find((c) => c.table === 'agents');
    expect(lookup?.filters).toEqual({ id: AGENT_ID, user_id: OWNER });
  });

  it('T-4 a refusal on a retry still writes nothing', async () => {
    mockDb.tables.agents = [agentRow({ user_id: OTHER_USER })];
    const res = await post(job(), { 'upstash-retried': '2' });
    expect(res.status).toBe(489);
    expect(writes()).toEqual([]);
  });

  it('T-5 a database error on the lookup stays retryable: 500, not 489, and nothing written', async () => {
    mockDb.agentLookupError = { message: 'connection reset' };
    const res = await post(job());
    expect(res.status).toBe(500);
    expect(res.headers.get('Upstash-NonRetryable-Error')).toBeNull();
    expect(writes()).toEqual([]);
    expect(mockRunLegacy).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing user_id', job({ user_id: undefined })],
    ['a non-UUID agent_id', job({ agent_id: 'not-a-uuid' })],
    ['an unknown execution_type', job({ execution_type: 'other' })],
  ])('T-6 a malformed job (%s) is refused with 489 and never reads the database', async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(489);
    expect(res.headers.get('Upstash-NonRetryable-Error')).toBe('true');
    expect(await res.json()).toEqual({ success: false, error: 'Job refused' });
    expect(mockDb.calls).toEqual([]);
    expect(mockRunLegacy).not.toHaveBeenCalled();
  });

  it('T-7 the 500 body hides the error outside development', async () => {
    setEnv('NODE_ENV', 'test');
    mockRunLegacy.mockRejectedValue(new Error(DETAIL_MARKER));
    const res = await post(job());
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Failed to process job' });
    expect(text).not.toContain(DETAIL_MARKER);
    expect(text).not.toContain('details');
  });

  it('T-8 the 500 body carries the error detail in development', async () => {
    setEnv('NODE_ENV', 'development');
    mockRunLegacy.mockRejectedValue(new Error(DETAIL_MARKER));
    const res = await post(job());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'Failed to process job', details: DETAIL_MARKER });
  });

  it('T-13 every log line carries the correlationId and no user-written content', async () => {
    await post(job(), { 'x-correlation-id': 'corr-1', 'upstash-message-id': 'msg-1' });
    mockDb.tables.agents = [agentRow({ user_id: OTHER_USER })];
    await post(job(), { 'x-correlation-id': 'corr-2' });
    mockDb.tables.agents = [agentRow()];
    mockRunLegacy.mockRejectedValue(new Error(DETAIL_MARKER));
    await post(job({ use_agentkit: false }), { 'x-correlation-id': 'corr-3' });
    mockRunAgentKit.mockClear();
    await post(job({ use_agentkit: true }), { 'x-correlation-id': 'corr-4' });

    expect(mockChildBindings).toEqual([
      { correlationId: 'corr-1', qstashMessageId: 'msg-1' },
      { correlationId: 'corr-2', qstashMessageId: undefined },
      { correlationId: 'corr-3', qstashMessageId: undefined },
      { correlationId: 'corr-4', qstashMessageId: undefined },
    ]);
    expect(mockLogCalls.length).toBeGreaterThan(0);
    const logged = JSON.stringify(mockLogCalls.map((c) => c.args));
    for (const sentinel of LOG_SENTINELS) expect(logged).not.toContain(sentinel);
  });

  it('T-13b a schema-failing body with sentinels (one in an enum field) is refused, and no log line carries them', async () => {
    // Zod echoes a rejected enum value in its issue list, so this pins RC-5 for
    // both the raw body and the issues on the `invalid_body` refusal line.
    const res = await post(job({ execution_type: 'SENTINEL-ENUM' }), { 'x-correlation-id': 'corr-schema' });
    expect(res.status).toBe(489);
    expect(res.headers.get('Upstash-NonRetryable-Error')).toBe('true');
    expect(mockDb.calls).toEqual([]);

    const refusal = mockLogCalls.find((c) => c.level === 'warn' && (c.args[0] as Row).reason === 'invalid_body');
    expect(refusal).toBeDefined();
    expect(mockChildBindings).toEqual([{ correlationId: 'corr-schema', qstashMessageId: undefined }]);
    const logged = JSON.stringify(mockLogCalls.map((c) => c.args));
    for (const sentinel of [...LOG_SENTINELS, 'SENTINEL-ENUM']) expect(logged).not.toContain(sentinel);
  });

  it('T-16 a legitimate retry records retry_count once, then runs', async () => {
    const res = await post(job(), { 'upstash-retried': '1' });
    expect(res.status).toBe(200);
    const retryWrites = executionUpdates().filter((c) => (c.payload as Row).retry_count !== undefined);
    expect(retryWrites).toHaveLength(1);
    expect(retryWrites[0].payload).toMatchObject({ retry_count: 1, status: 'running' });
    expect(mockRunLegacy).toHaveBeenCalledTimes(1);
  });

  it('T-17 a genuine runner failure keeps all of its bookkeeping', async () => {
    mockRunLegacy.mockRejectedValue(new Error(DETAIL_MARKER));
    const res = await post(job({ cron_expression: '0 * * * *', timezone: 'UTC' }));
    expect(res.status).toBe(500);
    expect(executionUpdates().some((c) => (c.payload as Row).status === 'failed')).toBe(true);
    const errorLogs = mockDb.calls.filter(
      (c) => c.table === 'agent_execution_logs' && c.op === 'insert' && (c.payload as Row).level === 'error'
    );
    expect(errorLogs).toHaveLength(1);
    const runTimes = mockDb.calls.filter((c) => c.table === 'agents' && c.op === 'update');
    expect(runTimes).toHaveLength(1);
    expect(runTimes[0].filters).toEqual({ id: AGENT_ID, user_id: OWNER });
    const stats = mockDb.calls.filter((c) => c.table === 'rpc:increment_agent_stats');
    expect(stats).toHaveLength(1);
    expect(stats[0].payload).toMatchObject({ agent_id_input: AGENT_ID, user_id_input: OWNER, success: false });
  });

  it('T-18 malformed JSON is refused with 489 and never reads the database', async () => {
    const res = await loadRoute().POST(request('{not json'));
    expect(res.status).toBe(489);
    expect(res.headers.get('Upstash-NonRetryable-Error')).toBe('true');
    expect(mockDb.calls).toEqual([]);
  });

  it('T-19 an inactive agent keeps today\'s behaviour: 500 with the failure writes', async () => {
    mockDb.tables.agents = [agentRow({ status: 'inactive' })];
    const res = await post(job());
    expect(res.status).toBe(500);
    expect(mockRunLegacy).not.toHaveBeenCalled();
    expect(executionUpdates().some((c) => (c.payload as Row).status === 'failed')).toBe(true);
    expect(mockDb.calls.some((c) => c.table === 'rpc:increment_agent_stats')).toBe(true);
  });

  it('T-20 the refusal body never carries details, even in development', async () => {
    setEnv('NODE_ENV', 'development');
    mockDb.tables.agents = [agentRow({ user_id: OTHER_USER })];
    const text = await (await post(job())).text();
    expect(text).not.toContain('details');
    const malformed = await (await post(job({ user_id: 'x' }))).text();
    expect(malformed).not.toContain('details');
  });

  it('T-21 every execution update is scoped to the owner: another user\'s execution row is never updated', async () => {
    mockDb.tables.agent_executions = [{ id: EXECUTION_ID, user_id: OTHER_USER }];
    const res = await post(job(), { 'upstash-retried': '1' });
    expect(res.status).toBe(200);
    expect(executionUpdates().length).toBeGreaterThan(0);
    for (const update of executionUpdates()) {
      expect(update.filters).toEqual({ id: EXECUTION_ID, user_id: OWNER });
      expect(update.matched).toBe(0);
    }
  });

  it('T-21b when the runner throws, every execution update (the failed one included) is scoped to the owner', async () => {
    mockDb.tables.agent_executions = [{ id: EXECUTION_ID, user_id: OTHER_USER }];
    mockRunLegacy.mockRejectedValue(new Error(DETAIL_MARKER));
    const res = await post(job());
    expect(res.status).toBe(500);

    const updates = executionUpdates();
    expect(updates.some((c) => (c.payload as Row).status === 'failed')).toBe(true);
    for (const update of updates) {
      expect(update.filters).toEqual({ id: EXECUTION_ID, user_id: OWNER });
      expect(update.matched).toBe(0);
    }
  });
});

// ── Signature (the real library) ────────────────────────────────────────────

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/** An HS256 token in the shape QStash signs: issuer Upstash, body = SHA-256 of the body. */
function sign(body: string, key: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iss: 'Upstash',
      sub: URL_,
      iat: now,
      nbf: now - 5,
      exp: now + 300,
      jti: 'jwt_test',
      body: createHash('sha256').update(body).digest('base64url'),
    })
  );
  const signature = createHmac('sha256', key).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

describe('POST /api/cron/process-queue: signature (real library)', () => {
  beforeEach(() => {
    mockWrap.real = true;
  });

  it('T-10 with keys set, a request without a signature gets 403 and nothing runs', async () => {
    setEnv('NODE_ENV', 'test');
    const res = await post(job());
    expect(res.status).toBe(403);
    expect(mockRunLegacy).not.toHaveBeenCalled();
    expect(mockDb.calls).toEqual([]);
  });

  it('T-11 a correctly signed request reaches the handler', async () => {
    setEnv('NODE_ENV', 'test');
    const body = JSON.stringify(job());
    const res = await loadRoute().POST(request(body, { 'upstash-signature': sign(body, SIGNING_KEY) }));
    expect(res.status).toBe(200);
    expect(mockRunLegacy).toHaveBeenCalledTimes(1);
  });

  it('T-11b a request signed with another key never reaches the handler', async () => {
    setEnv('NODE_ENV', 'test');
    const body = JSON.stringify(job());
    // The library throws on a bad signature instead of answering 403 (workplan
    // O-2), so either outcome is accepted here; the handler must not run.
    let outcome: number | 'threw';
    try {
      outcome = (await loadRoute().POST(request(body, { 'upstash-signature': sign(body, 'sig_not_the_key') }))).status;
    } catch {
      outcome = 'threw';
    }
    expect(outcome).not.toBe(200);
    expect(mockRunLegacy).not.toHaveBeenCalled();
    expect(mockDb.calls).toEqual([]);
  });

  it.each(['test', 'development', 'production'])(
    'T-12 with the signing keys unset, importing the route throws (NODE_ENV=%s)',
    (nodeEnv) => {
      setEnv('NODE_ENV', nodeEnv);
      setEnv('QSTASH_CURRENT_SIGNING_KEY', undefined);
      setEnv('QSTASH_NEXT_SIGNING_KEY', undefined);
      expect(() => loadRoute()).toThrow(/signing ?key/i);
    }
  );
});

// ── Source ──────────────────────────────────────────────────────────────────

describe('route source', () => {
  it('T-14 has no console.* call (comments stripped; CRLF-safe)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'route.ts'), 'utf8');
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\/\/.*$/, ''))
      .join('\n');
    expect(code).not.toMatch(/console\s*\./);
    expect(code).toMatch(/createLogger\(/);
  });
});
