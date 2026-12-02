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
 * PROD-1c F8-3 adds the post-run block, the engine choice and the GET. A run
 * finishes its post-run block once, as the session user, including when the
 * execution record is refused (T-1, T-2). The engine follows server config and
 * nothing in the body (T-3, T-4). The pilot's logs patch carries the run's real
 * outcome (T-5, T-5b). GET checks the session and scopes its read (T-6 to T-8).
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
/** The audit write, asserted on by the post-run tests (F8-3). Otherwise inert. */
const auditLog = jest.fn();
jest.mock('@/lib/services/AuditTrailService', () => ({
  ...jest.requireActual('@/tests/helpers/silentAuditTrail'),
  auditLog: (...a: unknown[]) => auditLog(...a),
}));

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
  auditLog.mockResolvedValue(undefined);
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

/* ───────────────────────────── PROD-1c F8-3 ───────────────────────────── */

/** The seams the post-run block passes through, after an executor returned. */
function postRunSeams() {
  impl.CreditService = {
    ...impl.CreditService,
    chargeTokensWithIntensity: jest.fn().mockResolvedValue({ charged: 60, multiplier: 1.2 }),
  };
  impl.AgentLogsRepository = { create: jest.fn().mockResolvedValue({ data: { id: 'log-1' }, error: null }) };
  impl.AgentStatsRepository = {
    ...impl.AgentStatsRepository,
    incrementStats: jest.fn().mockResolvedValue({ data: null, error: null }),
  };
  impl.ExecutionRepository = {
    create: jest.fn().mockResolvedValue({ data: { id: 'exec-1' }, error: null }),
    updateLogs: jest.fn().mockResolvedValue({ data: null, error: null }),
    findById: jest.fn().mockResolvedValue({ data: null, error: null }),
  };
}

const agentKitResult = {
  success: true,
  response: 'done',
  executionTime: 120,
  tokensUsed: { total: 50, prompt: 20, completion: 30 },
  iterations: 1,
  toolCalls: [],
  model: 'model-x',
  provider: 'provider-x',
};

const pilotResult = (success: boolean) => ({
  success,
  executionId: 'exec-pilot',
  output: { message: 'Workflow output' },
  stepsCompleted: success ? 1 : 0,
  stepsFailed: success ? 0 : 1,
  stepsSkipped: 0,
  totalExecutionTime: 90,
  totalTokensUsed: 40,
  ...(success ? {} : { error: 'step-1 failed' }),
});

/** Keys a caller might add. None is declared, so none may change the engine. */
const UNDECLARED_KEYS = { engine: 'other', executor: 'other', use_engine: true, debugMode: true };

describe('POST /api/run-agent: the post-run block (F8-3)', () => {
  beforeEach(() => {
    upToTheExecutor(false);
    postRunSeams();
    runAgentKit.mockResolvedValue(agentKitResult);
  });

  it('T-1 writes the execution record once and completes every later step once, as the session user', async () => {
    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json).not.toHaveProperty('warning');

    expect(impl.ExecutionRepository.create).toHaveBeenCalledTimes(1);
    expect(impl.ExecutionRepository.create.mock.calls[0][0]).toMatchObject({
      agent_id: AGENT,
      user_id: USER.id,
      execution_type: 'manual',
      status: 'completed',
    });
    expect(impl.AgentLogsRepository.create).toHaveBeenCalledTimes(1);
    expect(impl.AgentLogsRepository.create.mock.calls[0][0].user_id).toBe(USER.id);
    expect(impl.AgentStatsRepository.incrementStats).toHaveBeenCalledWith(AGENT, USER.id, true);
    expect(work.mock.calls.filter(([name]) => name === 'intensity')).toHaveLength(1);
    expect(impl.CreditService.chargeTokensWithIntensity).toHaveBeenCalledTimes(1);
    expect(impl.CreditService.chargeTokensWithIntensity.mock.calls[0][0]).toBe(USER.id);
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog.mock.calls[0][0]).toMatchObject({ action: 'AGENT_EXECUTED', userId: USER.id, entityId: AGENT });
  });

  it('T-2 still completes every later step once when the execution record is refused', async () => {
    impl.ExecutionRepository.create.mockResolvedValue({ data: null, error: new Error('refused') });

    const res = await POST(post(runBody));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json).not.toHaveProperty('warning');
    expect(impl.AgentLogsRepository.create).toHaveBeenCalledTimes(1);
    expect(impl.AgentStatsRepository.incrementStats).toHaveBeenCalledTimes(1);
    expect(impl.CreditService.chargeTokensWithIntensity).toHaveBeenCalledTimes(1);
    expect(auditLog).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/run-agent: server config alone chooses the engine (F8-3)', () => {
  const body = JSON.stringify({ agent_id: AGENT, execution_type: 'run', ...UNDECLARED_KEYS });

  beforeEach(() => {
    upToTheExecutor(true);
    postRunSeams();
    impl.WorkflowPilot = { execute: jest.fn().mockResolvedValue(pilotResult(true)) };
    runAgentKit.mockResolvedValue(agentKitResult);
  });

  it('T-3 runs the pilot when pilot_enabled is on, whatever else the body carries', async () => {
    impl.SystemConfigRepository = { getBoolean: jest.fn().mockResolvedValue(true) };

    await POST(post(body));

    expect(impl.WorkflowPilot.execute).toHaveBeenCalledTimes(1);
    expect(runAgentKit).not.toHaveBeenCalled();
  });

  it('T-4 runs the other engine when pilot_enabled is off, whatever else the body carries', async () => {
    impl.SystemConfigRepository = { getBoolean: jest.fn().mockResolvedValue(false) };

    await POST(post(body));

    expect(runAgentKit).toHaveBeenCalledTimes(1);
    expect(work.mock.calls.some(([name]) => name === 'WorkflowPilot')).toBe(false);
  });
});

describe('POST /api/run-agent: the pilot logs patch (F8-3, SA C-2)', () => {
  beforeEach(() => {
    upToTheExecutor(true);
    postRunSeams();
  });

  it('T-5 puts the logs under the logs column, with the real outcome', async () => {
    impl.WorkflowPilot = { execute: jest.fn().mockResolvedValue(pilotResult(true)) };

    await POST(post(runBody));

    expect(impl.ExecutionRepository.create).not.toHaveBeenCalled();
    expect(impl.ExecutionRepository.updateLogs).toHaveBeenCalledTimes(1);
    const [id, userId, patch] = impl.ExecutionRepository.updateLogs.mock.calls[0];
    expect(id).toBe('exec-pilot');
    // X-6: the patch and the read-back are scoped to the session user.
    expect(userId).toBe(USER.id);
    expect(impl.ExecutionRepository.findById).toHaveBeenCalledWith('exec-pilot', USER.id);
    expect(Object.keys(patch)).toEqual(['logs']);
    expect(patch.logs).toMatchObject({
      success: true,
      response: 'Workflow output',
      pilot: true,
      tokensUsed: { total: 40, adjusted: 60, intensityMultiplier: 1.2 },
    });
    expect(patch.logs).not.toHaveProperty('error');
  });

  it('T-5b keeps a failed run failed: success false, its error kept, no completed text', async () => {
    impl.WorkflowPilot = { execute: jest.fn().mockResolvedValue(pilotResult(false)) };

    await POST(post(runBody));

    const [, , patch] = impl.ExecutionRepository.updateLogs.mock.calls[0];
    expect(patch.logs.success).toBe(false);
    expect(patch.logs.error).toBe('step-1 failed');
    expect(patch.logs).not.toHaveProperty('response');
  });
});

describe('GET /api/run-agent: session and scope (F8-3)', () => {
  const get = (qs: string) => new Request(`http://localhost/api/run-agent?${qs}`);

  beforeEach(() => {
    impl.ExecutionRepository = {
      findForStatusQuery: jest.fn().mockResolvedValue({ data: [{ id: 'exec-1', status: 'completed' }], error: null }),
    };
  });

  it('T-6 401s with the standard body when there is no session, and builds no repository', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    const res = await GET(get(`agent_id=${AGENT}`));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(work).not.toHaveBeenCalled();
  });

  it('T-7 reads only the session user executions, and accepts the history call limit=5 (SA C-3)', async () => {
    const res = await GET(get(`agent_id=${AGENT}&limit=5`));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, executions: [{ id: 'exec-1', status: 'completed' }], count: 1 });
    expect(impl.ExecutionRepository.findForStatusQuery).toHaveBeenCalledWith({
      userId: USER.id,
      agentId: AGENT,
      executionId: undefined,
      limit: 5,
    });
  });

  it('T-7 serves the running-badge poll, scoped to the session user', async () => {
    const res = await GET(get(`agent_id=${AGENT}&status_only=true`));

    expect(res.status).toBe(200);
    expect(impl.ExecutionRepository.findForStatusQuery.mock.calls[0][0].userId).toBe(USER.id);
  });

  it.each([
    ['no id at all', ''],
    ['status_only with no id', 'status_only=true'],
  ])('T-8 400s with %s', async (_what, qs) => {
    const res = await GET(get(qs));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });
});
