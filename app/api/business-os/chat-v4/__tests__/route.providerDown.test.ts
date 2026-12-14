/**
 * POST /api/business-os/chat-v4 — when the PROVIDER fails, the owner is not
 * told they were misunderstood.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * REPORTED 2026-12-13, AND IT IS A REAL CONVERSATION.
 *
 * The OpenAI account ran out of credit at 06:13 UTC. From then on every chat
 * turn came back 429 `credit_balance_exhausted` with zero tokens spent — 128
 * of them before anyone noticed. The owner asked, in Hebrew:
 *
 *     כמה הכנסות היו לי החודש        (how much income did I have this month)
 *     כמה כסף נכנס החודש             (how much money came in this month)
 *
 * and both times read "לא הצלחתי להבין את הבקשה. אפשר לנסח אותה אחרת?" —
 * I did not understand, say it differently. Two ordinary sentences, and the
 * planner had not seen either of them.
 *
 * That answer is wrong in the way that costs the most: it is untrue, it sends
 * the owner off to rephrase something already correct, and it makes an outage
 * look like a product that cannot follow its owner's own language. The honest
 * answer for a failure on our side is the one the route already has for every
 * other such failure — a delay, try again in a moment.
 *
 * Pinned here: the sentence for a provider failure, in all three languages,
 * that it is NOT the misunderstanding sentence, and that it carries no
 * provider wording — no 429, no billing, no model name.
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

jest.mock('@/lib/business-os/bizql/memory/ConversationMemory', () => ({
  ...jest.requireActual('@/lib/business-os/bizql/memory/ConversationMemory'),
  getConversationMemory: () => ({
    load: async () => ({ turns: [] }),
    save: async () => undefined,
    clear: async () => undefined,
  }),
}));

/** Verbatim from `token_usage` on the day: this is what the provider said. */
const PROVIDER_429 =
  '429 You have no credits remaining. Add credits to continue using the API at ' +
  'https://platform.openai.com/settings/organization/billing/.';

const DIAGNOSTICS = {
  model: 'gpt-4o-mini',
  catalogVersion: 'v',
  entitiesOffered: [],
  promptTokens: 0,
  completionTokens: 0,
  repairAttempted: false,
  durationMs: 4244,
  cache: 'miss' as const,
};

const mockPlan = jest.fn();

jest.mock('@/lib/business-os/bizql/planner/Planner', () => ({
  getBizQLPlanner: () => ({ plan: () => mockPlan() }),
}));

import { POST } from '../route';

const USER = { id: '2f734ed5-3681-4049-880d-3de7b096bea3', email: 'owner@example.com' };

function turn(message: string, language: 'en' | 'he' | 'es'): NextRequest {
  return new NextRequest('http://localhost/api/business-os/chat-v4', {
    method: 'POST',
    body: JSON.stringify({ message, language }),
    headers: {
      'content-type': 'application/json',
      'x-correlation-id': '9c7a0c55-2222-4222-8222-222222222222',
    },
  });
}

/** What the planner returns when the provider call threw. */
function providerFailed() {
  return { ok: false as const, error: PROVIDER_429, providerFailed: true, diagnostics: DIAGNOSTICS };
}

/** What it returns when the planner RAN and could not plan. */
function couldNotPlan() {
  return { ok: false as const, error: 'The planner did not return a plan.', diagnostics: DIAGNOSTICS };
}

const ORIGINAL_ENV = process.env.NODE_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue(USER);
  Object.assign(process.env, { NODE_ENV: 'production' });
});

afterAll(() => {
  Object.assign(process.env, { NODE_ENV: ORIGINAL_ENV });
});

describe('a provider failure is not a misunderstanding', () => {
  it.each([
    ['he', 'כמה הכנסות היו לי החודש', 'לא הצלחתי להשלים את הבקשה כרגע. אפשר לנסות שוב בעוד רגע.'],
    ['en', 'how much came in this month', "I couldn't complete that just now. Please try again in a moment."],
    ['es', 'cuánto ingresé este mes', 'No pude completarlo ahora mismo. Inténtalo de nuevo en un momento.'],
  ] as const)('%s: says it could not finish, not that it did not follow', async (language, say, expected) => {
    mockPlan.mockResolvedValueOnce(providerFailed() as never);

    const res = await POST(turn(say, language));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(false);
    expect(body.error).toBe(expected);
  });

  it('never says "say it another way" about a question it never read', async () => {
    mockPlan.mockResolvedValueOnce(providerFailed() as never);

    const body = await (await POST(turn('כמה כסף נכנס החודש', 'he'))).json();

    expect(body.error).not.toContain('להבין');
    expect(body.error).not.toContain('אחרת');
  });

  it('leaks none of the provider\'s own words to the owner', async () => {
    mockPlan.mockResolvedValueOnce(providerFailed() as never);

    const body = await (await POST(turn('how much came in this month', 'en'))).json();
    const whole = JSON.stringify(body);

    for (const leak of ['429', 'credits', 'billing', 'openai', 'gpt-4o-mini']) {
      expect(whole.toLowerCase()).not.toContain(leak);
    }
  });

  /*
   * The other half of the fix, and the one that keeps it honest: a planner that
   * genuinely could not plan must still say so. Without this the change would
   * read as "call everything a delay", which hides real misunderstandings.
   */
  it('still says it did not follow when the planner actually ran', async () => {
    mockPlan.mockResolvedValueOnce(couldNotPlan() as never);

    const body = await (await POST(turn('fnord the widgets', 'he'))).json();

    expect(body.success).toBe(false);
    expect(body.error).toBe('לא הצלחתי להבין את הבקשה. אפשר לנסח אותה אחרת?');
  });
});
