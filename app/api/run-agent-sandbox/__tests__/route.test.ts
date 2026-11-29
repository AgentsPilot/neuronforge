/**
 * POST /api/run-agent-sandbox (PROD-1c F8-1).
 *
 * The sandbox used to pass `debugMode` / `debugRunId` from its body to the
 * engine, which then waited 5 seconds before every step. The happy path below
 * sends both and checks that the engine receives neither: `execute` gets six
 * arguments, so positions 7 and 8 are empty, and the response carries no
 * `debugRunId`. Also pinned: 404 outside development, 401 without a session,
 * 400 for a body that is not JSON or fails the schema.
 *
 * Every seam is mocked at module level, so nothing here reaches the network.
 */

const getUser = jest.fn();
jest.mock('@/lib/supabaseServerAuth', () => ({
  createAuthenticatedServerClient: async () => ({ auth: { getUser: () => getUser() } }),
}));

const execute = jest.fn();
jest.mock('@/lib/pilot', () => ({
  WorkflowPilot: class {
    execute = (...args: unknown[]) => execute(...args);
  },
}));

const preparePluginTokens = jest.fn();
jest.mock('@/lib/services/PluginTokenService', () => ({
  preparePluginTokens: (...args: unknown[]) => preparePluginTokens(...args),
}));

import { POST } from '@/app/api/run-agent-sandbox/route';

const USER = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const STEPS = [{ id: 'step-1', name: 'Step', type: 'action' }];

const post = (body: string) =>
  new Request('http://localhost/api/run-agent-sandbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });

const env = process.env as Record<string, string | undefined>;
const ORIGINAL_NODE_ENV = env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  env.NODE_ENV = 'development';
  getUser.mockResolvedValue({ data: { user: USER }, error: null });
  execute.mockResolvedValue({
    success: true,
    executionId: 'exec-1',
    stepsCompleted: 1,
    stepsFailed: 0,
    stepsSkipped: 0,
    totalTokensUsed: 0,
    totalExecutionTime: 1,
    output: { message: 'done' },
    completedStepIds: ['step-1'],
    failedStepIds: [],
    skippedStepIds: [],
  });
});

afterAll(() => {
  env.NODE_ENV = ORIGINAL_NODE_ENV;
});

describe('POST /api/run-agent-sandbox', () => {
  it('ignores debugMode and debugRunId: the engine gets neither, the response names neither', async () => {
    const res = await POST(
      post(JSON.stringify({ agent_name: 'Sandbox', pilot_steps: STEPS, debugMode: true, debugRunId: 'another-run' }))
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json).not.toHaveProperty('debugRunId');

    expect(execute).toHaveBeenCalledTimes(1);
    const args = execute.mock.calls[0];
    expect(args).toHaveLength(6);
    expect(args[1]).toBe(USER.id);
    expect(JSON.stringify(args)).not.toContain('another-run');
  });

  it('runs as the session user with the schema defaults', async () => {
    await POST(post(JSON.stringify({ agent_name: 'Sandbox', pilot_steps: STEPS })));

    const [agent, userId, userPrompt, inputValues] = execute.mock.calls[0];
    expect(userId).toBe(USER.id);
    expect(agent.user_id).toBe(USER.id);
    expect(agent.plugins_required).toEqual([]);
    expect(userPrompt).toBe('');
    expect(inputValues).toEqual({});
    expect(preparePluginTokens).not.toHaveBeenCalled();
  });

  it('404s outside development', async () => {
    env.NODE_ENV = 'production';

    const res = await POST(post(JSON.stringify({ agent_name: 'Sandbox', pilot_steps: STEPS })));

    expect(res.status).toBe(404);
    expect(getUser).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('401s with no session, even when the body is not JSON', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    const res = await POST(post('{ not json'));

    expect(res.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it('400s a body that is not JSON', async () => {
    const res = await POST(post('{ not json'));

    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank agent_name', { agent_name: '  ', pilot_steps: STEPS }],
    ['empty pilot_steps', { agent_name: 'Sandbox', pilot_steps: [] }],
  ])('400s %s', async (_what, body) => {
    const res = await POST(post(JSON.stringify(body)));

    expect(res.status).toBe(400);
    expect((await res.json()).success).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });
});
