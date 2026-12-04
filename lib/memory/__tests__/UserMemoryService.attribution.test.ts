/**
 * X-1 slice X1-0: the user-memory extraction a run triggers is tagged with the
 * agent and the run that caused it. The ids come from the trailing
 * `attribution` argument only, never from the `executionId` argument (on the
 * AgentKit path that is a stored id, not the run's). The existing
 * seven-argument call behaves as before.
 *
 * Every seam is mocked; nothing leaves the process.
 */

// A module, so its top-level names do not collide with other test files'.
export {};

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const AGENT = '00000000-0000-4000-8000-0000000000b1';
const STORED_EXECUTION_ID = '00000000-0000-4000-8000-0000000000c1';
const RUN_SESSION = '00000000-0000-4000-8000-0000000000d1';
const RUN_EXECUTION = '00000000-0000-4000-8000-0000000000e1';

function mockSeams(chatContexts: any[], chatRequests: any[]) {
  jest.doMock('@/lib/ai/providerFactory', () => ({
    PROVIDERS: { OPENAI: 'openai' },
    ProviderFactory: {
      getProvider: () => ({
        chatCompletion: async (request: any, context: any) => {
          chatRequests.push(request);
          chatContexts.push(context);
          // No memories extracted, so nothing is saved.
          return { choices: [{ message: { content: JSON.stringify({ memories: [] }) } }] };
        },
      }),
    },
  }));

  jest.doMock('@/lib/services/AuditTrailService', () => ({
    AuditTrailService: { getInstance: () => ({ log: jest.fn(async () => undefined) }) },
  }));
}

async function extract(withAttribution: boolean) {
  const chatContexts: any[] = [];
  const chatRequests: any[] = [];
  jest.resetModules();
  mockSeams(chatContexts, chatRequests);
  const { UserMemoryService } = await import('../UserMemoryService');
  // Nothing is extracted, so the client is never reached; any access fails the test.
  const client = new Proxy(
    {},
    {
      get() {
        throw new Error('no database access is expected here');
      },
    }
  ) as any;
  const service = new UserMemoryService(client);

  const args = [
    OWNER,
    AGENT,
    STORED_EXECUTION_ID,
    'Inbox watcher',
    '{"q":"x"}',
    '{"ok":true}',
    'Watches the inbox',
  ] as const;

  const result = withAttribution
    ? await service.extractMemoriesFromExecution(...args, {
        sessionId: RUN_SESSION,
        executionId: RUN_EXECUTION,
      })
    : await service.extractMemoriesFromExecution(...args);

  return { result, chatContexts, chatRequests };
}

let consoleSpies: jest.SpyInstance[] = [];
beforeEach(() => {
  // The service still logs through console (follow-up F-1); keep test output quiet.
  consoleSpies = (['log', 'warn', 'error'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined)
  );
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  jest.resetModules();
});

describe('UserMemoryService extraction attribution', () => {
  it('tags the call with the owner, the agent and the run', async () => {
    const { chatContexts } = await extract(true);

    expect(chatContexts).toHaveLength(1);
    expect(chatContexts[0]).toMatchObject({
      userId: OWNER,
      feature: 'memory_system',
      activity_type: 'user_memory_extraction',
      agent_id: AGENT,
      sessionId: RUN_SESSION,
      execution_id: RUN_EXECUTION,
    });
  });

  it('never takes the execution id from the executionId argument', async () => {
    const { chatContexts } = await extract(true);
    expect(chatContexts[0].execution_id).not.toBe(STORED_EXECUTION_ID);

    const unattributed = await extract(false);
    expect(unattributed.chatContexts[0]).not.toHaveProperty('execution_id');
  });

  it('keeps the seven-argument call working, with no run keys', async () => {
    const { result, chatContexts } = await extract(false);

    expect(result).toEqual([]);
    expect(chatContexts[0].userId).toBe(OWNER);
    expect(chatContexts[0].agent_id).toBe(AGENT);
    expect(chatContexts[0]).not.toHaveProperty('sessionId');
    expect(chatContexts[0]).not.toHaveProperty('execution_id');
  });

  it('sends the same prompt with and without attribution', async () => {
    const withIt = await extract(true);
    const without = await extract(false);
    expect(withIt.chatRequests[0]).toEqual(without.chatRequests[0]);
  });
});
