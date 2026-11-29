/**
 * POST and GET /api/run-agent: the boundary and the error bodies.
 *
 * PROD-1c F8-1 (RC-4) gave this route a Zod schema and moved the body read
 * after auth. The first block pins the paths that return before any real work:
 * no session, a body that is not JSON, a missing `agent_id`, a field of the
 * wrong type. On each of them no repository is built, no credit check runs and
 * the engine is never called. Outside development the 400 carries no `details`.
 *
 * PROD-1c F8-2 adds the error bodies. The 401 has the standard shape, and no
 * raw exception text reaches the client outside development (SA D-4, RC-1,
 * RC-5, RC-6). Only the engine's own errors are shown to the owner: the
 * pre-flight message and the execution-quota message, which the run page
 * matches on to offer its billing link.
 *
 * Not here, by SA ruling D-6: the queue branch. It is unreachable (an executor
 * always returns a result or the route returns 500 first), so a test that
 * forced its way in would exercise code that cannot run. The rule that no
 * request value names the user of a run is pinned by source instead, in
 * runAgentBoundary.guard.test.ts next to this file. The happy path (debug
 * fields stripped before `execute`) is pinned by the schema test, the F8-1
 * source guard and QA's local run, not here.
 *
 * Every seam is mocked at module level, so nothing here reaches the network.
 */

import { ExecutionError, ValidationError } from '@/lib/pilot/types';

const getUser = jest.fn();
/** The `profiles` timezone read on the pilot path (`.from().select().eq().single()`). */
const profileRow = jest.fn();
const serverClient = () => ({
  auth: { getUser: () => getUser() },
  from: () => ({
    select: () => ({ eq: () => ({ single: () => profileRow() }) }),
  }),
});
/** Replaced per test where the client itself must fail. */
const makeClient = jest.fn();
jest.mock('@/lib/supabaseServerAuth', () => ({
  createAuthenticatedServerClient: () => makeClient(),
}));
jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

/** Anything past the boundary. None of it may run on the boundary paths. */
const work = jest.fn();
/** Per-test method implementations, keyed by class name. */
const impl: Record<string, Record<string, jest.Mock>> = {};
const recordingClass = (name: string) =>
  class {
    constructor() {
      work(name);
      Object.assign(this, impl[name] ?? {});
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
const runAgentKit = jest.fn();
jest.mock('@/lib/agentkit/runAgentKit', () => ({
  runAgentKit: (...a: unknown[]) => {
    work('agentkit', ...a);
    return runAgentKit(...a);
  },
}));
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

import { GET, POST } from '@/app/api/run-agent/route';

const USER = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const AGENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** Text that must never reach a production response body. */
const MARKER = 'internal-detail-7f3a';

const post = (body: string) =>
  new Request('http://localhost/api/run-agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

const env = process.env as Record<string, string | undefined>;
const ORIGINAL_NODE_ENV = env.NODE_ENV;

/** An agent owned by the session user. `pilot_steps` decides the executor. */
const agentRow = (withSteps: boolean) => ({
  id: AGENT,
  user_id: USER.id,
  agent_name: 'Agent',
  user_prompt: 'p',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  plugins_required: [],
  ...(withSteps ? { pilot_steps: [{ id: 'step-1', type: 'action' }] } : {}),
});

/** Wire the seams a run passes through before an executor is called. */
function upToTheExecutor(withSteps: boolean) {
  impl.AgentStatsRepository = { getLastRunCost: jest.fn().mockResolvedValue({ data: null, error: null }) };
  impl.CreditService = { checkExecutionAllowed: jest.fn().mockResolvedValue({ allowed: true }) };
  impl.AgentRepository = { findById: jest.fn().mockResolvedValue({ data: agentRow(withSteps), error: null }) };
  impl.AgentConfigurationRepository = { getInputValues: jest.fn().mockResolvedValue({ data: null, error: null }) };
  impl.SystemConfigRepository = { getBoolean: jest.fn().mockResolvedValue(true) };
}

const runBody = JSON.stringify({ agent_id: AGENT, execution_type: 'run' });

beforeEach(() => {
  jest.clearAllMocks();
  for (const key of Object.keys(impl)) delete impl[key];
  getUser.mockResolvedValue({ data: { user: USER }, error: null });
  profileRow.mockResolvedValue({ data: { timezone: 'Europe/London' }, error: null });
  makeClient.mockImplementation(async () => serverClient());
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

  it('401s with the standard error body', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    const res = await POST(post(runBody));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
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

describe('POST /api/run-agent: an AgentKit failure (L-2)', () => {
  beforeEach(() => {
    upToTheExecutor(false);
    runAgentKit.mockRejectedValue(new Error(MARKER));
  });

  it('is a fixed sentence in production', async () => {
    env.NODE_ENV = 'production';

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json).toEqual({ success: false, error: 'AgentKit execution failed', agentkit: true });
    expect(JSON.stringify(json)).not.toContain(MARKER);
  });

  it('carries the raw message as details in development', async () => {
    env.NODE_ENV = 'development';

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe('AgentKit execution failed');
    expect(json.details).toBe(MARKER);
  });
});

describe('POST /api/run-agent: a pilot failure (L-1, SA D-4 and RC-1)', () => {
  const QUOTA =
    "You've reached your execution limit (10 of 10 runs used). Upgrade your plan to continue running agents.";

  const failWith = (err: Error) => {
    upToTheExecutor(true);
    impl.WorkflowPilot = { execute: jest.fn().mockRejectedValue(err) };
  };

  beforeEach(() => {
    env.NODE_ENV = 'production';
  });

  it('reaches the engine through the real profile read, not a caught TypeError (RC-6)', async () => {
    failWith(new ValidationError('Agent has no workflow steps defined'));

    await POST(post(runBody));

    expect(profileRow).toHaveBeenCalledTimes(1);
    expect(impl.WorkflowPilot.execute).toHaveBeenCalledTimes(1);
    const inputValues = impl.WorkflowPilot.execute.mock.calls[0][3];
    expect(inputValues._user_timezone).toBe('Europe/London');
  });

  it("shows the engine's own pre-flight message to the owner", async () => {
    const message = 'Workflow pre-flight validation failed: step-1 has no action';
    failWith(new ValidationError(message));

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(json.error).toBe(message);
    expect(json).not.toHaveProperty('details');
  });

  it('shows the execution-quota message verbatim, so the run page still offers billing', async () => {
    failWith(new ExecutionError(QUOTA, undefined, { reason: 'execution_quota_exceeded' }));

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe(QUOTA);
    // The strings `app/v2/agents/[id]/run/page.tsx` matches on.
    expect(json.error).toContain('execution limit');
    expect(json.error).toContain('Upgrade your plan');
  });

  it('hides any other exception, such as a database error, behind a fixed sentence', async () => {
    failWith(new Error(`Failed to create workflow execution: ${MARKER}`));

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json).toEqual({ success: false, error: 'Workflow pilot execution failed', pilot: true });
    expect(JSON.stringify(json)).not.toContain(MARKER);
  });

  it('carries the hidden message as details in development only', async () => {
    env.NODE_ENV = 'development';
    failWith(new Error(`Failed to create workflow execution: ${MARKER}`));

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(json.error).toBe('Workflow pilot execution failed');
    expect(json.details).toContain(MARKER);
  });
});

describe('GET /api/run-agent: an unexpected failure (L-7, RC-5)', () => {
  const get = () => new Request(`http://localhost/api/run-agent?agent_id=${AGENT}`);

  beforeEach(() => {
    makeClient.mockRejectedValue(new Error(MARKER));
  });

  it('sends no raw text in production', async () => {
    env.NODE_ENV = 'production';

    const res = await GET(get());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json).toEqual({ success: false, error: 'Internal server error' });
    expect(JSON.stringify(json)).not.toContain(MARKER);
  });

  it('carries the raw message as details in development', async () => {
    env.NODE_ENV = 'development';

    const res = await GET(get());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.details).toBe(MARKER);
    expect(json).not.toHaveProperty('message');
  });
});
