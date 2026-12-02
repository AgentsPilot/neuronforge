/**
 * The run routes' request schemas (PROD-1c F8-1).
 *
 * Two things are pinned. First, the debug switch is gone: a body carrying
 * `debugMode` / `debugRunId` parses, and neither key survives into the parsed
 * value the routes read. Second, the schema refuses nothing that works today:
 * every body shape an in-repo caller sends to /api/run-agent is listed below,
 * by file, and must parse. A new 400 for a working caller is the regression
 * this schema could most easily introduce.
 */

import {
  RunAgentRequestSchema,
  RunAgentSandboxRequestSchema,
  RunAgentStatusQuerySchema,
} from '@/lib/validation/run-agent-schema';

const AGENT = 'a1b2c3d4-0000-4000-8000-000000000001';

/** Every in-repo sender of POST /api/run-agent, with the body it sends. */
const CALLER_BODIES: Array<[string, Record<string, unknown>]> = [
  ['app/v2/agent-list/page.tsx', { agent_id: AGENT, input_variables: {}, use_queue: true, execution_type: 'manual' }],
  ['app/v2/agents/[id]/page.tsx', { agent_id: AGENT, input_variables: { a: 1 }, execution_type: 'run', session_id: 's-1' }],
  [
    'app/v2/agents/[id]/run/page.tsx',
    { agent_id: AGENT, input_variables: { a: 'x' }, execution_type: 'run', use_queue: false, session_id: 's-2' },
  ],
  [
    'components/agents/AgentList.tsx',
    { agent_id: AGENT, input_variables: {}, use_queue: true, use_agentkit: true, execution_type: 'manual' },
  ],
  // Sends `user_prompt`, which the route has never read. It must still parse.
  ['components/dashboard/AgentRunForm.tsx', { agent_id: AGENT, input_variables: {}, user_prompt: 'hi' }],
  // `input_variables: undefined` is dropped by JSON.stringify, so no key arrives.
  ['components/dashboard/AgentSandBox/useAgentSandbox.ts', { agent_id: AGENT, execution_type: 'run', use_queue: true }],
  ['components/dev/PilotTestButton.tsx', { agent_id: AGENT, input_variables: {}, execution_type: 'test' }],
  ['lib/agentRunner.ts', { agent_id: AGENT, input_variables: {}, override_user_prompt: 'p' }],
  ['lib/hooks/useAgentExecution.ts', { agent_id: AGENT, use_queue: true, user_id: null }],
  [
    'app/test-plugins-v2/page.tsx',
    { agent_id: AGENT, input_variables: {}, override_user_prompt: 'p', execution_type: 'test' },
  ],
];

/**
 * Every field the schema declares (PROD-1c F8-3). The route reads only these,
 * so this list is the whole of what a request can say. The engine is chosen by
 * server config, and nothing here names it.
 */
const DECLARED_FIELDS = [
  'agent_id',
  'execution_id',
  'execution_type',
  'input_variables',
  'override_user_prompt',
  'session_id',
  'use_queue',
];

describe('RunAgentRequestSchema', () => {
  it.each(CALLER_BODIES)('accepts the body %s sends', (_caller, body) => {
    expect(RunAgentRequestSchema.safeParse(body).success).toBe(true);
  });

  it('drops debugMode and debugRunId, so they cannot reach the engine', () => {
    const parsed = RunAgentRequestSchema.parse({
      agent_id: AGENT,
      debugMode: true,
      debugRunId: 'another-runs-id',
    });
    expect(parsed).not.toHaveProperty('debugMode');
    expect(parsed).not.toHaveProperty('debugRunId');
    expect(parsed).toEqual({ agent_id: AGENT });
  });

  it('keeps every declared field it is given', () => {
    const body = {
      agent_id: AGENT,
      input_variables: { k: 'v' },
      override_user_prompt: 'p',
      execution_id: 'e-1',
      use_queue: true,
      execution_type: 'test',
      session_id: 's-1',
    };
    expect(RunAgentRequestSchema.parse(body)).toEqual(body);
  });

  it('declares exactly the known fields, none of them about the engine (F8-3)', () => {
    expect(Object.keys(RunAgentRequestSchema.shape).sort()).toEqual(DECLARED_FIELDS);
  });

  it.each(CALLER_BODIES)('parses the body %s sends to declared fields only', (_caller, body) => {
    const parsed = RunAgentRequestSchema.parse(body);
    for (const key of Object.keys(parsed)) expect(DECLARED_FIELDS).toContain(key);
  });

  /*
   * PROD-1c F8-2. A run's identity is the session user. `user_id` is not a
   * field of the request, so a body that carries one still parses (the one
   * sender, an unused hook, sends `null`) and the key never reaches the route.
   */
  it('does not declare user_id', () => {
    expect('user_id' in RunAgentRequestSchema.shape).toBe(false);
  });

  it.each([
    ['another user id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'],
    ['null', null],
  ])('drops a body user_id (%s)', (_what, userId) => {
    const parsed = RunAgentRequestSchema.parse({ agent_id: AGENT, use_queue: true, user_id: userId });
    expect(parsed).not.toHaveProperty('user_id');
    expect(parsed).toEqual({ agent_id: AGENT, use_queue: true });
  });

  it.each([
    ['a missing agent_id', { input_variables: {} }],
    ['an empty agent_id', { agent_id: '' }],
    ['a non-string agent_id', { agent_id: 42 }],
    ['a non-boolean use_queue', { agent_id: AGENT, use_queue: 'yes' }],
    ['a non-object input_variables', { agent_id: AGENT, input_variables: 'x' }],
    ['a null input_variables', { agent_id: AGENT, input_variables: null }],
  ])('refuses %s', (_what, body) => {
    expect(RunAgentRequestSchema.safeParse(body).success).toBe(false);
  });

  it('refuses a body that is not an object', () => {
    expect(RunAgentRequestSchema.safeParse(null).success).toBe(false);
    expect(RunAgentRequestSchema.safeParse([]).success).toBe(false);
  });
});

describe('RunAgentStatusQuerySchema (GET, PROD-1c F8-3)', () => {
  const query = (qs: string) => RunAgentStatusQuerySchema.safeParse(Object.fromEntries(new URLSearchParams(qs)));

  it.each([
    ['the history call (components/agents/AgentList.tsx)', `agent_id=${AGENT}&limit=5`],
    ['the running-badge poll (components/agents/AgentList.tsx)', `agent_id=${AGENT}&status_only=true`],
    ['a lookup by execution id', 'execution_id=e-1'],
  ])('accepts %s', (_what, qs) => {
    expect(query(qs).success).toBe(true);
  });

  it('strips limit instead of refusing it (SA C-3): the server keeps its own limit', () => {
    const parsed = query(`agent_id=${AGENT}&limit=5`);
    expect(parsed.success && parsed.data).toEqual({ agent_id: AGENT });
  });
});

describe('RunAgentSandboxRequestSchema', () => {
  const STEPS = [{ id: 'step-1', type: 'action' }];

  it('accepts the tester body and fills the defaults the route used to', () => {
    const parsed = RunAgentSandboxRequestSchema.parse({ agent_name: 'Sandbox', pilot_steps: STEPS });
    expect(parsed).toEqual({
      agent_name: 'Sandbox',
      pilot_steps: STEPS,
      plugins_required: [],
      user_prompt: '',
      input_variables: {},
    });
  });

  it('drops debugMode and debugRunId', () => {
    const parsed = RunAgentSandboxRequestSchema.parse({
      agent_name: 'Sandbox',
      pilot_steps: STEPS,
      debugMode: true,
      debugRunId: 'x',
    });
    expect(parsed).not.toHaveProperty('debugMode');
    expect(parsed).not.toHaveProperty('debugRunId');
  });

  it('keeps agent_name as sent', () => {
    expect(RunAgentSandboxRequestSchema.parse({ agent_name: ' A ', pilot_steps: STEPS }).agent_name).toBe(' A ');
  });

  it.each([
    ['a missing agent_name', { pilot_steps: STEPS }],
    ['a blank agent_name', { agent_name: '   ', pilot_steps: STEPS }],
    ['missing pilot_steps', { agent_name: 'A' }],
    ['empty pilot_steps', { agent_name: 'A', pilot_steps: [] }],
    ['non-array pilot_steps', { agent_name: 'A', pilot_steps: {} }],
    ['a non-string plugin', { agent_name: 'A', pilot_steps: STEPS, plugins_required: [1] }],
  ])('refuses %s', (_what, body) => {
    expect(RunAgentSandboxRequestSchema.safeParse(body).success).toBe(false);
  });
});
