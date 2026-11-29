/**
 * POST /api/run-agent: the boundary in front of the engine (PROD-1c F8-1, RC-4).
 *
 * F8-1 gave this route a Zod schema and moved the body read after auth. These
 * tests pin the paths that return before any real work: no session, a body that
 * is not JSON, a missing `agent_id`, a field of the wrong type. On each of them
 * no repository is built, no credit check runs and the engine is never called.
 * Outside development the 400 carries no `details`.
 *
 * The happy path (debug fields stripped before `execute`) is pinned by the
 * schema test (lib/validation/__tests__/run-agent-schema.test.ts), the source
 * guard (lib/pilot/__tests__/noCallerControlledDebugPath.guard.test.ts) and
 * QA's local run (V-6), not here: reaching `execute` needs about 15 mocks.
 * That split is a recorded deviation from the new-api-route checklist.
 *
 * Every seam is mocked at module level, so nothing here reaches the network.
 */

const getUser = jest.fn();
jest.mock('@/lib/supabaseServerAuth', () => ({
  createAuthenticatedServerClient: async () => ({ auth: { getUser: () => getUser() } }),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

/** Anything past the boundary. None of it may run on the paths tested here. */
const work = jest.fn();
const recordingClass = (name: string) =>
  class {
    constructor() {
      work(name);
    }
  };
jest.mock('@/lib/repositories', () => ({
  AgentRepository: recordingClass('AgentRepository'),
  AgentStatsRepository: recordingClass('AgentStatsRepository'),
  AgentConfigurationRepository: recordingClass('AgentConfigurationRepository'),
  AgentLogsRepository: recordingClass('AgentLogsRepository'),
  ExecutionRepository: recordingClass('ExecutionRepository'),
  ExecutionLogRepository: recordingClass('ExecutionLogRepository'),
  SystemConfigRepository: recordingClass('SystemConfigRepository'),
}));
jest.mock('@/lib/services/CreditService', () => ({ CreditService: recordingClass('CreditService') }));
jest.mock('@/lib/pilot', () => ({ WorkflowPilot: recordingClass('WorkflowPilot') }));
jest.mock('@/lib/queues/qstashQueue', () => ({ addManualExecution: (...a: unknown[]) => work('queue', ...a) }));
jest.mock('@/lib/agentkit/runAgentKit', () => ({ runAgentKit: (...a: unknown[]) => work('agentkit', ...a) }));
jest.mock('@/lib/utils/runAgentWithContext', () => ({
  runAgentWithContext: (...a: unknown[]) => work('legacy', ...a),
}));
jest.mock('@/lib/utils/extractPdfTextFromBase64', () => ({
  extractPdfTextFromBase64: (...a: unknown[]) => work('pdf', ...a),
}));
jest.mock('@/lib/utils/updateAgentIntensity', () => ({
  updateAgentIntensityMetrics: (...a: unknown[]) => work('intensity', ...a),
}));
jest.mock('@/lib/services/AuditTrailService', () => jest.requireActual('@/tests/helpers/silentAuditTrail'));

import { POST } from '@/app/api/run-agent/route';

const USER = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const AGENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const post = (body: string) =>
  new Request('http://localhost/api/run-agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

const env = process.env as Record<string, string | undefined>;
const ORIGINAL_NODE_ENV = env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: USER }, error: null });
});

afterEach(() => {
  env.NODE_ENV = ORIGINAL_NODE_ENV;
});

describe('POST /api/run-agent: the boundary', () => {
  it('401s with no session, even when the body is not JSON (the body is read after auth)', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    const res = await POST(post('{ not json'));

    expect(res.status).toBe(401);
    expect(work).not.toHaveBeenCalled();
  });

  it('400s a body that is not JSON', async () => {
    const res = await POST(post('{ not json'));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('400s a body with no agent_id', async () => {
    const res = await POST(post(JSON.stringify({ input_variables: {} })));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('400s a field of the wrong type', async () => {
    const res = await POST(post(JSON.stringify({ agent_id: AGENT, use_queue: 'yes' })));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('sends no details outside development', async () => {
    env.NODE_ENV = 'production';

    const res = await POST(post(JSON.stringify({ agent_id: 7 })));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json).not.toHaveProperty('details');
  });

  it('sends the Zod issues as details in development', async () => {
    env.NODE_ENV = 'development';

    const res = await POST(post(JSON.stringify({ agent_id: 7 })));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.details).toBeDefined();
  });
});
