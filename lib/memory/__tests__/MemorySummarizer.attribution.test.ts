/**
 * X-1 slice X1-0: a run's memory summary and its embedding are tagged with the
 * run that caused them.
 *
 * - The summary call carries the owner, the agent, and the run's session and
 *   execution ids, taken from `input.attribution` only (never from
 *   `input.execution_id`, which on the AgentKit path is a stored id).
 * - The async embedding is recorded on the owner, not the platform account,
 *   with the same ids.
 * - Without attribution the contexts carry no session or execution key.
 * - The prompt is identical with and without attribution, and attribution
 *   never reaches the stored memory row (C-6).
 *
 * Every seam is mocked; nothing leaves the process.
 */

// A module, so its top-level names do not collide with other test files'.
export {};

const ORIGINAL_ENV = { ...process.env };

const OWNER = '00000000-0000-4000-8000-0000000000a1';
const AGENT = '00000000-0000-4000-8000-0000000000b1';
const STORED_EXECUTION_ID = '00000000-0000-4000-8000-0000000000c1';
const RUN_SESSION = '00000000-0000-4000-8000-0000000000d1';
const RUN_EXECUTION = '00000000-0000-4000-8000-0000000000e1';

const MEMORY = {
  summary: 'Checked the inbox; nothing new.',
  sentiment: 'neutral',
  key_outcomes: { success: true },
  patterns_detected: {},
  suggestions: {},
};

const BASE_INPUT = {
  execution_id: STORED_EXECUTION_ID,
  agent_id: AGENT,
  user_id: OWNER,
  run_number: 0,
  agent_name: 'Inbox watcher',
  agent_description: 'Watches the inbox',
  input: { q: 'x' },
  output: { ok: true },
  status: 'success' as const,
  model_used: 'workflow_orchestrator',
  credits_consumed: 0,
  execution_time_ms: 10,
};

interface Captured {
  chatContexts: any[];
  chatRequests: any[];
  embeddingContexts: any[];
  insertedRows: any[];
}

function mockSeams(captured: Captured) {
  const client = {
    rpc: jest.fn(async () => ({ data: 1, error: null })),
    from: jest.fn(() => ({
      insert: (row: any) => {
        captured.insertedRows.push(row);
        return {
          select: () => ({
            single: async () => ({ data: { id: 'memory-1', run_number: 1 }, error: null }),
          }),
        };
      },
      update: () => ({ eq: async () => ({ error: null }) }),
    })),
  };

  jest.doMock('@supabase/supabase-js', () => ({ createClient: jest.fn(() => client) }));

  jest.doMock('@/lib/ai/providerFactory', () => ({
    PROVIDERS: { OPENAI: 'openai' },
    ProviderFactory: {
      getProvider: () => ({
        chatCompletion: async (request: any, context: any) => {
          captured.chatRequests.push(request);
          captured.chatContexts.push(context);
          return {
            choices: [{ message: { content: JSON.stringify(MEMORY) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          };
        },
        createEmbedding: async (_request: any, context: any) => {
          captured.embeddingContexts.push(context);
          return { data: [{ embedding: new Array(1536).fill(0) }] };
        },
      }),
    },
  }));

  jest.doMock('../MemoryConfigService', () => ({
    MemoryConfigService: {
      getSummarizationConfig: async () => ({ model: 'test-model', temperature: 0.3, max_tokens: 500 }),
      getImportanceConfig: async () => ({ base_score: 5 }),
      getEmbeddingConfig: async () => ({ model: 'test-embedding', dimensions: 1536, batch_size: 100 }),
    },
  }));

  jest.doMock('@/lib/services/AuditTrailService', () => ({
    AuditTrailService: { getInstance: () => ({ log: jest.fn(async () => undefined) }) },
  }));
}

async function run(input: any): Promise<Captured> {
  const captured: Captured = { chatContexts: [], chatRequests: [], embeddingContexts: [], insertedRows: [] };
  jest.resetModules();
  mockSeams(captured);
  const { MemorySummarizer } = await import('../MemorySummarizer');
  await new MemorySummarizer().summarizeExecution(input);
  // The embedding is fire-and-forget; let it settle.
  for (let i = 0; i < 20 && captured.embeddingContexts.length === 0; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  return captured;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key-for-tests';
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  jest.resetModules();
});

describe('MemorySummarizer with a run attribution', () => {
  it('tags the summary call with the owner, the agent and the run', async () => {
    const c = await run({
      ...BASE_INPUT,
      attribution: { sessionId: RUN_SESSION, executionId: RUN_EXECUTION },
    });

    expect(c.chatContexts).toHaveLength(1);
    expect(c.chatContexts[0]).toMatchObject({
      userId: OWNER,
      feature: 'memory_system',
      agent_id: AGENT,
      sessionId: RUN_SESSION,
      execution_id: RUN_EXECUTION,
    });
  });

  it('takes the execution id from the attribution, never from the stored input id', async () => {
    const c = await run({
      ...BASE_INPUT,
      attribution: { sessionId: RUN_SESSION, executionId: RUN_EXECUTION },
    });

    expect(c.chatContexts[0].execution_id).toBe(RUN_EXECUTION);
    expect(c.chatContexts[0].execution_id).not.toBe(STORED_EXECUTION_ID);
    expect(c.embeddingContexts[0].execution_id).toBe(RUN_EXECUTION);
  });

  it('records the async embedding on the owner and the run, not the platform account', async () => {
    const c = await run({
      ...BASE_INPUT,
      attribution: { sessionId: RUN_SESSION, executionId: RUN_EXECUTION },
    });

    expect(c.embeddingContexts).toHaveLength(1);
    expect(c.embeddingContexts[0]).toMatchObject({
      userId: OWNER,
      feature: 'memory_system',
      activity_type: 'async_embedding',
      agent_id: AGENT,
      sessionId: RUN_SESSION,
      execution_id: RUN_EXECUTION,
    });
    expect(c.embeddingContexts[0].userId).not.toBe('system');
  });
});

describe('MemorySummarizer without a run attribution', () => {
  it('adds no session or execution key to either context', async () => {
    const c = await run({ ...BASE_INPUT });

    expect(c.chatContexts[0]).not.toHaveProperty('sessionId');
    expect(c.chatContexts[0]).not.toHaveProperty('execution_id');
    expect(c.chatContexts[0].userId).toBe(OWNER);
    expect(c.chatContexts[0].agent_id).toBe(AGENT);

    expect(c.embeddingContexts[0]).not.toHaveProperty('sessionId');
    expect(c.embeddingContexts[0]).not.toHaveProperty('execution_id');
    expect(c.embeddingContexts[0].userId).toBe(OWNER);
  });
});

describe('C-6: the prompt and the stored row do not change', () => {
  it('sends identical messages with and without attribution', async () => {
    const without = await run({ ...BASE_INPUT });
    const withIt = await run({
      ...BASE_INPUT,
      attribution: { sessionId: RUN_SESSION, executionId: RUN_EXECUTION },
    });

    expect(withIt.chatRequests).toHaveLength(1);
    expect(withIt.chatRequests[0]).toEqual(without.chatRequests[0]);
    const prompt = JSON.stringify(withIt.chatRequests[0].messages);
    expect(prompt).not.toContain(RUN_SESSION);
    expect(prompt).not.toContain(RUN_EXECUTION);
  });

  it('never writes attribution into the stored memory row', async () => {
    const without = await run({ ...BASE_INPUT });
    const withIt = await run({
      ...BASE_INPUT,
      attribution: { sessionId: RUN_SESSION, executionId: RUN_EXECUTION },
    });

    expect(withIt.insertedRows).toHaveLength(1);
    const row = withIt.insertedRows[0];
    expect(row).not.toHaveProperty('attribution');
    expect(row.execution_id).toBe(STORED_EXECUTION_ID);
    const serialised = JSON.stringify(row);
    expect(serialised).not.toContain(RUN_SESSION);
    expect(serialised).not.toContain(RUN_EXECUTION);

    // Same fields as an unattributed save, apart from the write timestamp.
    const strip = (r: any) => ({ ...r, run_timestamp: undefined });
    expect(strip(row)).toEqual(strip(without.insertedRows[0]));
  });
});
