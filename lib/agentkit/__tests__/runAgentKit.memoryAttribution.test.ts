/**
 * X-1 slice X1-0: through the real `runAgentKit`, the real memory injector,
 * summariser and extractor, every memory AI call carries the caller's session
 * and execution ids.
 *
 * - The pilot passes both ids: the memory search, the summary, its embedding
 *   and the extraction all carry them, on the owner and the agent.
 * - The summary's call context takes the execution id from the parameter, never
 *   from the made-up id the AgentKit summary stores with the memory.
 * - The route branches pass a session id only: only `sessionId` is set.
 *
 * Seams (C-5), each mocked explicitly so nothing leaves the process:
 *   ./agentkitClient, ./convertPlugins, @/lib/server/plugin-executer-v2,
 *   @/lib/ai/providerFactory, @/lib/ai/providers/openaiProvider,
 *   @/lib/services/SystemConfigService, @/lib/memory/MemoryConfigService,
 *   @/lib/services/AuditTrailService (with `log`), @supabase/supabase-js.
 * The provider stub answers every call; no test passes because a call failed
 * (each test asserts the run succeeded and every expected call was made).
 *
 * Fake timers: the 3 s memory-load race timer is never cleared (follow-up F-8),
 * so it is faked and discarded rather than left running after the test.
 */

// A module, so its top-level names do not collide with other test files'.
export {};

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const AGENT_ID = '00000000-0000-4000-8000-0000000000b1';
const RUN_SESSION = '00000000-0000-4000-8000-0000000000d1';
const RUN_EXECUTION = '00000000-0000-4000-8000-0000000000e1';

const MEMORY = {
  summary: 'Answered the question.',
  sentiment: 'neutral',
  key_outcomes: { success: true },
  patterns_detected: {},
  suggestions: {},
};

interface Captured {
  chat: any[];
  embeddings: any[];
  insertedMemoryRows: any[];
}

/** A query chain: every builder method returns the chain; awaiting gives no rows. */
function chain(captured: Captured, table: string): any {
  const proxy: any = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
        }
        if (prop === 'single' || prop === 'maybeSingle') {
          return async () =>
            table === 'run_memories:insert'
              ? { data: { id: 'memory-1', run_number: 1 }, error: null }
              : { data: null, error: { message: 'no rows' } };
        }
        if (prop === 'insert') {
          return (row: any) => {
            if (table === 'run_memories') captured.insertedMemoryRows.push(row);
            return chain(captured, `${table}:insert`);
          };
        }
        return () => proxy;
      },
    }
  );
  return proxy;
}

function mockSeams(captured: Captured) {
  const client = {
    from: jest.fn((table: string) => chain(captured, table)),
    rpc: jest.fn(async (fn: string) =>
      fn === 'get_next_run_number' ? { data: 1, error: null } : { data: [], error: null }
    ),
  };
  jest.doMock('@supabase/supabase-js', () => ({ createClient: jest.fn(() => client) }));

  jest.doMock('@/lib/agentkit/agentkitClient', () => ({
    openai: {},
    AGENTKIT_CONFIG: { model: 'test-model', temperature: 0, maxIterations: 3, timeout: 1000 },
  }));

  jest.doMock('@/lib/agentkit/convertPlugins', () => ({
    convertPluginsToTools: jest.fn(async () => []),
    getPluginContextPrompt: jest.fn(async () => ''),
  }));

  jest.doMock('@/lib/server/plugin-executer-v2', () => ({
    PluginExecuterV2: { getInstance: jest.fn(async () => ({})) },
  }));

  jest.doMock('@/lib/ai/providers/openaiProvider', () => ({
    OpenAIProvider: class {},
    OPENAI_MODELS: { GPT_4O_MINI: 'test-mini' },
  }));

  jest.doMock('@/lib/services/SystemConfigService', () => ({
    SystemConfigService: {
      getBoolean: jest.fn(async (_s: unknown, _k: string, fallback: boolean) => fallback),
      getNumber: jest.fn(async (_s: unknown, _k: string, fallback: number) => fallback),
    },
  }));

  jest.doMock('@/lib/memory/MemoryConfigService', () => ({
    MemoryConfigService: {
      getGlobalConfig: async () => ({ enabled: true, debug_mode: false }),
      getInjectionConfig: async () => ({
        max_tokens: 800,
        min_recent_runs: 0,
        max_recent_runs: 3,
        semantic_search_limit: 3,
        semantic_threshold: 0.7,
      }),
      getSummarizationConfig: async () => ({ model: 'test-model', temperature: 0.3, max_tokens: 500 }),
      getImportanceConfig: async () => ({ base_score: 5 }),
      getEmbeddingConfig: async () => ({ model: 'test-embedding', dimensions: 1536, batch_size: 100 }),
    },
  }));

  jest.doMock('@/lib/services/AuditTrailService', () => ({
    AuditTrailService: { getInstance: () => ({ log: jest.fn(async () => undefined) }) },
  }));

  const provider = {
    chatCompletion: jest.fn(async (_request: any, context: any) => {
      captured.chat.push(context);
      if (context.activity_type === 'memory_summarization') {
        return {
          choices: [{ message: { content: JSON.stringify(MEMORY) } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        };
      }
      if (context.activity_type === 'user_memory_extraction') {
        return { choices: [{ message: { content: JSON.stringify({ memories: [] }) } }] };
      }
      // The agent's own turn: a final answer with no tool calls.
      return {
        choices: [{ message: { role: 'assistant', content: 'done' } }],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      };
    }),
    createEmbedding: jest.fn(async (_request: any, context: any) => {
      captured.embeddings.push(context);
      return { data: [{ embedding: new Array(1536).fill(0) }] };
    }),
  };
  jest.doMock('@/lib/ai/providerFactory', () => ({
    PROVIDERS: { OPENAI: 'openai', ANTHROPIC: 'anthropic' },
    ProviderFactory: { getProvider: () => provider },
  }));
}

const AGENT = {
  id: AGENT_ID,
  agent_name: 'Question answerer',
  system_prompt: 'Answer the question.',
  user_prompt: 'Answer the question.',
  plugins_required: [] as string[],
};

async function runWith(sessionId?: string, executionId?: string): Promise<{ result: any; c: Captured }> {
  const c: Captured = { chat: [], embeddings: [], insertedMemoryRows: [] };
  jest.resetModules();
  mockSeams(c);
  const { runAgentKit } = await import('@/lib/agentkit/runAgentKit');

  const result = await runAgentKit(OWNER, AGENT, 'What is new?', undefined, sessionId, executionId);

  // The summary and extraction are fire-and-forget; let them settle.
  for (let i = 0; i < 200; i++) {
    const extracted = c.chat.some((ctx) => ctx.activity_type === 'user_memory_extraction');
    const embedded = c.embeddings.some((ctx) => ctx.activity_type === 'async_embedding');
    if (extracted && embedded) break;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { result, c };
}

const ORIGINAL_ENV = { ...process.env };
let consoleSpies: jest.SpyInstance[] = [];

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key-for-tests';
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  // runAgentKit and the memory services still log through console (F-1).
  consoleSpies = (['log', 'warn', 'error'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined)
  );
});

afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  jest.clearAllTimers();
  jest.useRealTimers();
  process.env = { ...ORIGINAL_ENV };
  jest.resetModules();
});

function byActivity(list: any[], activity: string) {
  const found = list.filter((ctx) => ctx.activity_type === activity);
  expect(found).toHaveLength(1);
  return found[0];
}

describe('runAgentKit memory path, called by the pilot with both ids', () => {
  it('tags the memory search, summary, embedding and extraction with the run', async () => {
    const { result, c } = await runWith(RUN_SESSION, RUN_EXECUTION);

    expect(result.success).toBe(true);

    const expected = {
      userId: OWNER,
      feature: 'memory_system',
      agent_id: AGENT_ID,
      sessionId: RUN_SESSION,
      execution_id: RUN_EXECUTION,
    };
    expect(byActivity(c.embeddings, 'semantic_memory_search')).toMatchObject(expected);
    expect(byActivity(c.chat, 'memory_summarization')).toMatchObject(expected);
    expect(byActivity(c.embeddings, 'async_embedding')).toMatchObject(expected);
    expect(byActivity(c.chat, 'user_memory_extraction')).toMatchObject(expected);
  });

  it('keeps the stored memory id and never puts it on the call contexts', async () => {
    const { c } = await runWith(RUN_SESSION, RUN_EXECUTION);

    expect(c.insertedMemoryRows).toHaveLength(1);
    const storedId = c.insertedMemoryRows[0].execution_id;
    expect(typeof storedId).toBe('string');
    expect(storedId).not.toBe(RUN_EXECUTION);
    expect(c.insertedMemoryRows[0]).not.toHaveProperty('attribution');

    expect(byActivity(c.chat, 'memory_summarization').execution_id).toBe(RUN_EXECUTION);
    expect(byActivity(c.chat, 'user_memory_extraction').execution_id).toBe(RUN_EXECUTION);
  });
});

describe('runAgentKit memory path, called by a route with a session id only', () => {
  it('sets only sessionId on the memory calls', async () => {
    const { result, c } = await runWith(RUN_SESSION, undefined);

    expect(result.success).toBe(true);

    const memoryCalls = [
      byActivity(c.embeddings, 'semantic_memory_search'),
      byActivity(c.chat, 'memory_summarization'),
      byActivity(c.embeddings, 'async_embedding'),
      byActivity(c.chat, 'user_memory_extraction'),
    ];
    for (const ctx of memoryCalls) {
      expect(ctx.userId).toBe(OWNER);
      expect(ctx.agent_id).toBe(AGENT_ID);
      expect(ctx.sessionId).toBe(RUN_SESSION);
      expect(ctx).not.toHaveProperty('execution_id');
    }
  });
});
