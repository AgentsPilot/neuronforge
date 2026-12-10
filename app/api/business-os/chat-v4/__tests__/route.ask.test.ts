/**
 * POST /api/business-os/chat-v4 — a question reaches the owner, the note to
 * ourselves does not.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WENT OUT BEFORE THIS
 *
 * The planner returned the raw problem string as the clarification, and the
 * route stored that same string as the question it was awaiting an answer to.
 * So the owner read "a declared grouping was bypassed.", and `pendingQuestion`
 * then fed it into the next prompt as something we had asked them.
 *
 * These drive the real route with a planner that returns an ask descriptor, and
 * pin the three things that have to be true of that branch:
 *
 *   the owner reads the SENTENCE, and the problem string appears nowhere in the
 *     response at all;
 *   what is stored is that sentence, as both the pending question and the turn
 *     summary, because both are rendered into the next prompt;
 *   the plan the ask suppressed is kept for the measurement, in the
 *     development-only `debug.suppressedPlan` and never in `debug.plan`, which
 *     the eval reads as the plan that shipped.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

jest.mock('@/lib/services/AuditTrailService', () => ({
  AuditTrail: { log: jest.fn() },
  AuditTrailService: { getInstance: () => ({ log: jest.fn().mockResolvedValue(undefined) }) },
}));

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

/** No preferences row is the honest stub: the route falls back to its default clock. */
jest.mock('@/lib/supabaseServer', () => {
  const result = { data: null, error: null };
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'limit', 'order', 'neq', 'gt', 'lt']) {
    chain[method] = () => chain;
  }
  chain.single = async () => result;
  chain.maybeSingle = async () => result;
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return { supabaseServer: { from: () => chain } };
});

jest.mock('@/lib/business-os/userCurrency', () => ({ resolveUserCurrency: async () => 'USD' }));

jest.mock('@/lib/business-os/llm/modelSettings', () => {
  const actual = jest.requireActual('@/lib/business-os/llm/modelSettings');
  return { ...actual, isBosLlmAreaEnabled: async () => true };
});

jest.mock('@/lib/business-os/bizql/telemetry/ChatBudget', () => ({
  checkBudget: async () => ({
    allowed: true,
    turnsUsed: 1,
    turnsLimit: 100,
    turnsRemaining: 99,
    warn: false,
    resetsAt: null,
  }),
}));

jest.mock('@/lib/business-os/bizql/mutate/ConfirmationStore', () => ({
  getConfirmationStore: () => ({ take: async () => null, clear: async () => undefined }),
  readConfirmationReply: () => null,
}));
jest.mock('@/lib/business-os/bizql/mutate/PendingFillStore', () => ({
  ...jest.requireActual('@/lib/business-os/bizql/mutate/PendingFillStore'),
  getPendingFillStore: () => ({ take: async () => null, clear: async () => undefined }),
}));
jest.mock('@/lib/business-os/bizql/mutate/PendingChoiceStore', () => ({
  ...jest.requireActual('@/lib/business-os/bizql/mutate/PendingChoiceStore'),
  getPendingChoiceStore: () => ({ take: async () => null, clear: async () => undefined }),
}));

jest.mock('@/lib/repositories/BusinessProfileRepository', () => ({
  businessProfileRepository: { findByUserId: async () => ({ data: { language: 'en' } }) },
}));

/** What the context was asked to remember. The subject of half this file. */
const saved: Array<Record<string, unknown>> = [];
jest.mock('@/lib/business-os/bizql/memory/ConversationMemory', () => ({
  ...jest.requireActual('@/lib/business-os/bizql/memory/ConversationMemory'),
  getConversationMemory: () => ({
    load: async () => ({ turns: [] }),
    save: async (_userId: string, context: Record<string, unknown>) => {
      saved.push(context);
    },
    clear: async () => undefined,
  }),
}));

const PROBLEM =
  'the request named a word this field does not have. steps[0]: ' +
  'the user said "archived", and \'invoices.status\' has no such value';

const SUPPRESSED = [
  { id: 's1', op: 'find', entity: 'invoices', where: [{ field: 'status', op: 'eq', value: 'cancelled' }] },
];

const mockPlan = jest.fn(async () => ({
  ok: true as const,
  ask: {
    descriptor: {
      askClass: 'unknown_filter_word' as const,
      entity: 'invoices',
      field: 'status',
      saidWord: 'archived',
      problem: PROBLEM,
    },
    exhausted: false,
    suppressedSteps: SUPPRESSED,
    // Loaded once by the planner for this turn and carried, so the route does
    // not read the same table again to render one question.
    userEnumLabels: {},
  },
  diagnostics: {
    model: 'gpt-4o-mini',
    catalogVersion: 'v',
    entitiesOffered: [],
    promptTokens: 11_000,
    completionTokens: 40,
    repairAttempted: true,
    durationMs: 10,
    cache: 'miss' as const,
  },
}));

jest.mock('@/lib/business-os/bizql/planner/Planner', () => ({
  getBizQLPlanner: () => ({ plan: () => mockPlan() }),
}));

import { POST } from '../route';

const USER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };

function turn(message: string): NextRequest {
  return new NextRequest('http://localhost/api/business-os/chat-v4', {
    method: 'POST',
    body: JSON.stringify({ message, language: 'en' }),
    headers: {
      'content-type': 'application/json',
      'x-correlation-id': '9c7a0c55-1111-4111-8111-111111111111',
    },
  });
}

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  saved.length = 0;
  mockGetUser.mockResolvedValue(USER);
  Object.assign(process.env, { NODE_ENV: 'development' });
});

afterAll(() => {
  Object.assign(process.env, { NODE_ENV: ORIGINAL_ENV });
});

describe('an ask reaches the owner as a question', () => {
  it('returns the rendered sentence, not the problem string', async () => {
    const res = await POST(turn('show me invoices that are archived'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(typeof body.clarification).toBe('string');
    expect(body.clarification.length).toBeGreaterThan(8);

    // The sentence is built from catalog labels, so it reads as a question.
    expect(body.clarification).not.toContain('steps[');
    expect(body.clarification).not.toContain('does not have. steps');
    // The owner's own word, quoted back: the whole point of this trigger.
    expect(body.clarification).toContain('archived');

    // And the problem string appears NOWHERE in the response, not appended, not
    // parenthesised, not in the debug sentence the client might render.
    expect(JSON.stringify({ ...body, debug: undefined })).not.toContain(PROBLEM);
  });

  it('stores the sentence as the pending question and as the summary', async () => {
    const res = await POST(turn('show me invoices that are archived'));
    const body = await res.json();

    expect(saved).toHaveLength(1);
    const context = saved[0] as {
      pendingQuestion?: string;
      asked?: string[];
      turns?: Array<{ summary: string }>;
    };

    expect(context.pendingQuestion).toBe(body.clarification);
    // The summary is rendered into the next prompt as well, so a problem string
    // here would re-enter the conversation by the back door.
    expect(context.turns?.[0]?.summary).toBe(body.clarification);
    expect(JSON.stringify(context)).not.toContain('steps[');

    // And the class key, so the same question is not asked twice.
    expect(context.asked).toEqual(['unknown_filter_word:invoices.status']);
  });

  it('keeps the suppressed plan for the measurement, in debug and nowhere else', async () => {
    const res = await POST(turn('show me invoices that are archived'));
    const body = await res.json();

    expect(body.debug?.suppressedPlan).toEqual(SUPPRESSED);
    expect(body.debug?.askClass).toBe('unknown_filter_word');
    // NEVER `debug.plan`: the eval harness reads that as the plan that shipped,
    // so a suppressed plan there would be asserted as though it had run.
    expect(body.debug?.plan).toBeUndefined();
    // The problem string is kept here, and only here.
    expect(body.debug).toBeDefined();
  });

  it('returns no debug at all outside development', async () => {
    Object.assign(process.env, { NODE_ENV: 'production' });

    const res = await POST(turn('show me invoices that are archived'));
    const body = await res.json();

    expect(body.clarification.length).toBeGreaterThan(8);
    expect(body.debug).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('suppressedPlan');
    expect(JSON.stringify(body)).not.toContain('cancelled');
  });
});

describe('a dead end is a statement, so nothing is left pending', () => {
  it('stores no pending question when the ask was already asked', async () => {
    mockPlan.mockResolvedValueOnce({
      ok: true as const,
      ask: {
        descriptor: {
          askClass: 'unknown_filter_word' as const,
          entity: 'invoices',
          field: 'status',
          saidWord: 'archived',
          problem: PROBLEM,
        },
        exhausted: true,
        suppressedSteps: SUPPRESSED,
        userEnumLabels: {},
      },
      diagnostics: {
        model: 'gpt-4o-mini',
        catalogVersion: 'v',
        entitiesOffered: [],
        promptTokens: 11_000,
        completionTokens: 40,
        repairAttempted: true,
        durationMs: 10,
        cache: 'miss' as const,
      },
    });

    const res = await POST(turn('show me invoices that are archived'));
    const body = await res.json();

    expect(body.clarification).toMatch(/page/i);
    expect(body.clarificationOptions).toBeUndefined();

    const context = saved[0] as { pendingQuestion?: string };
    // Storing a statement as the pending question would make the owner's next
    // message read as an answer to a dead end.
    expect(context.pendingQuestion).toBeUndefined();
  });
});

describe('the model asking in its own words is counted too', () => {
  const MODEL_QUESTION = 'Which contact did you mean?';

  function modelAsks(repeated: boolean) {
    return {
      ok: true as const,
      clarification: MODEL_QUESTION,
      modelAskKey: 'model:which contact did you mean',
      modelAskRepeated: repeated,
      diagnostics: {
        model: 'gpt-4o-mini',
        catalogVersion: 'v',
        entitiesOffered: [],
        promptTokens: 11_000,
        completionTokens: 40,
        repairAttempted: false,
        durationMs: 10,
        cache: 'miss' as const,
      },
    };
  }

  it('records a key for it, so never-the-same-question-twice covers it', async () => {
    /*
     * Several of the new checks name `clarification` as a legal move, so this
     * pre-existing path is now a likely outcome of them. It had no key, so the
     * model could ask the same thing on every turn, and no class, so the
     * false-ask counts were blind to the channel they were pushing volume into.
     */
    mockPlan.mockResolvedValueOnce(modelAsks(false) as never);

    const res = await POST(turn('find a contact'));
    const body = await res.json();

    expect(body.clarification).toBe(MODEL_QUESTION);
    expect(body.debug?.askClass).toBe('model');

    const context = saved[0] as { pendingQuestion?: string; asked?: string[] };
    expect(context.pendingQuestion).toBe(MODEL_QUESTION);
    expect(context.asked).toEqual(['model:which contact did you mean']);
  });

  it('names the dead end rather than asking the same thing a third time', async () => {
    mockPlan.mockResolvedValueOnce(modelAsks(true) as never);

    const res = await POST(turn('find a contact'));
    const body = await res.json();

    expect(body.clarification).not.toBe(MODEL_QUESTION);
    expect(body.clarification.length).toBeGreaterThan(8);
    expect(body.debug?.askClass).toBe('model');

    // A statement, so nothing is pending: storing it would make the owner's next
    // message read as an answer to a dead end.
    const context = saved[0] as { pendingQuestion?: string };
    expect(context.pendingQuestion).toBeUndefined();
  });
});
