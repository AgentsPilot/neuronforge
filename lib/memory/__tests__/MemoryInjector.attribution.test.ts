/**
 * X-1 slice X1-0: the memory search embedding a run makes while loading its
 * memory is recorded on the owner, the agent and the run, not the platform
 * account.
 *
 * Every seam is mocked: the Supabase client is a chain that answers with no
 * rows, the provider is a stub, config and audit are stubs.
 */

// A module, so its top-level names do not collide with other test files'.
export {};

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const AGENT = '00000000-0000-4000-8000-0000000000b1';
const RUN_SESSION = '00000000-0000-4000-8000-0000000000d1';
const RUN_EXECUTION = '00000000-0000-4000-8000-0000000000e1';

/** A query chain: every builder method returns the chain; awaiting it gives no rows. */
function emptyChain(): any {
  const chain: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
        }
        return () => chain;
      },
    }
  );
  return chain;
}

function fakeClient(): any {
  return {
    from: jest.fn(() => emptyChain()),
    rpc: jest.fn(async () => ({ data: [], error: null })),
  };
}

function mockSeams(embeddingContexts: any[], semanticSearchLimit: number) {
  jest.doMock('@/lib/ai/providerFactory', () => ({
    PROVIDERS: { OPENAI: 'openai' },
    ProviderFactory: {
      getProvider: () => ({
        chatCompletion: async () => {
          throw new Error('no chat call is expected here');
        },
        createEmbedding: async (_request: any, context: any) => {
          embeddingContexts.push(context);
          return { data: [{ embedding: new Array(1536).fill(0) }] };
        },
      }),
    },
  }));

  jest.doMock('../MemoryConfigService', () => ({
    MemoryConfigService: {
      getInjectionConfig: async () => ({
        max_tokens: 800,
        min_recent_runs: 0,
        max_recent_runs: 3,
        semantic_search_limit: semanticSearchLimit,
        semantic_threshold: 0.7,
      }),
      getEmbeddingConfig: async () => ({ model: 'test-embedding', dimensions: 1536, batch_size: 100 }),
    },
  }));

  jest.doMock('@/lib/services/AuditTrailService', () => ({
    AuditTrailService: { getInstance: () => ({ log: jest.fn(async () => undefined) }) },
  }));
}

async function load(semanticSearchLimit = 3) {
  const embeddingContexts: any[] = [];
  jest.resetModules();
  mockSeams(embeddingContexts, semanticSearchLimit);
  const { MemoryInjector } = await import('../MemoryInjector');
  return { injector: new MemoryInjector(fakeClient()), embeddingContexts };
}

let consoleSpies: jest.SpyInstance[] = [];
beforeEach(() => {
  // The injector still logs through console (follow-up F-1); keep test output quiet.
  consoleSpies = (['log', 'warn', 'error'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined)
  );
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  jest.resetModules();
});

describe('MemoryInjector search embedding', () => {
  it('is recorded on the owner, the agent and the run when attribution is passed', async () => {
    const { injector, embeddingContexts } = await load();

    await injector.buildMemoryContext(AGENT, OWNER, { userInput: 'hello' }, {
      sessionId: RUN_SESSION,
      executionId: RUN_EXECUTION,
    });

    expect(embeddingContexts).toHaveLength(1);
    expect(embeddingContexts[0]).toMatchObject({
      userId: OWNER,
      feature: 'memory_system',
      activity_type: 'semantic_memory_search',
      agent_id: AGENT,
      sessionId: RUN_SESSION,
      execution_id: RUN_EXECUTION,
    });
    expect(embeddingContexts[0].userId).not.toBe('system');
  });

  it('works with the three-argument call, on the caller-supplied owner, with no run keys', async () => {
    const { injector, embeddingContexts } = await load();

    await injector.buildMemoryContext(AGENT, OWNER, { userInput: 'hello' });

    expect(embeddingContexts).toHaveLength(1);
    expect(embeddingContexts[0].userId).toBe(OWNER);
    expect(embeddingContexts[0].agent_id).toBe(AGENT);
    expect(embeddingContexts[0]).not.toHaveProperty('sessionId');
    expect(embeddingContexts[0]).not.toHaveProperty('execution_id');
  });

  it('makes no embedding call when semantic search is off', async () => {
    const { injector, embeddingContexts } = await load(0);

    await injector.buildMemoryContext(AGENT, OWNER, { userInput: 'hello' }, {
      sessionId: RUN_SESSION,
      executionId: RUN_EXECUTION,
    });

    expect(embeddingContexts).toHaveLength(0);
  });

  it('makes no embedding call when there is no input', async () => {
    const { injector, embeddingContexts } = await load();

    await injector.buildMemoryContext(AGENT, OWNER, undefined, {
      sessionId: RUN_SESSION,
      executionId: RUN_EXECUTION,
    });

    expect(embeddingContexts).toHaveLength(0);
  });
});
