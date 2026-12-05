/**
 * Identity lock for POST /api/generate/input-schema (identity sweep row 16, SA Q1).
 *
 * The route requires a session, and the AI-analytics attribution for the LLM
 * call is the session user. A `userId` in the body is ignored.
 *
 * Every seam is mocked: no provider, prompt file or database is reached.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockChatCompletion = jest.fn();
jest.mock('@/lib/ai/providers/openaiProvider', () => ({
  OpenAIProvider: {
    getInstance: () => ({
      chatCompletion: (...args: unknown[]) => mockChatCompletion(...args),
    }),
  },
}));

jest.mock('@/app/api/types/PromptLoader', () => ({
  PromptLoader: jest.fn().mockImplementation(() => ({
    replaceKeywords: () => 'system prompt',
  })),
}));

jest.mock('@/lib/analytics/aiAnalytics', () => ({
  AIAnalyticsService: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@/lib/supabaseServer', () => ({ supabaseServer: {} }));

jest.mock('@/lib/logger', () => {
  const make = (): Record<string, unknown> => ({
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    child: () => make(),
  });
  return { createLogger: () => make() };
});

import { POST } from '@/app/api/generate/input-schema/route';

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/generate/input-schema', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockChatCompletion.mockResolvedValue({
    choices: [{ message: { content: JSON.stringify([{ name: 'email', type: 'string' }]) } }],
  });
});

describe('POST /api/generate/input-schema: identity is the session user', () => {
  it('T1: 401s with no session even when the body and header name a user, and never calls the LLM', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(
      post({ prompt: 'Summarise my email', userId: OTHER_USER_ID }, { 'x-user-id': OTHER_USER_ID })
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockChatCompletion).not.toHaveBeenCalled();
  });

  it('T1b: with no session, an invalid or malformed body is still a 401, so the session check runs before validation (QA EC-2)', async () => {
    mockGetUser.mockResolvedValue(null);

    const missingPrompt = await POST(post({ plugins: [], userId: OTHER_USER_ID }));
    expect(missingPrompt.status).toBe(401);
    expect(await missingPrompt.json()).toEqual({ success: false, error: 'Unauthorized' });

    const malformed = await POST(
      new Request('http://localhost/api/generate/input-schema', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      })
    );
    expect(malformed.status).toBe(401);

    expect(mockChatCompletion).not.toHaveBeenCalled();
  });

  it('T2: attributes the LLM call to the session user, ignoring a userId in the body', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(
      post(
        { prompt: 'Summarise my email', plugins: ['google-mail'], userId: OTHER_USER_ID },
        { 'x-user-id': OTHER_USER_ID }
      )
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ input_schema: [{ name: 'email', type: 'string' }] });
    expect(mockChatCompletion).toHaveBeenCalledTimes(1);
    const context = mockChatCompletion.mock.calls[0][1] as { userId: string };
    expect(context.userId).toBe(SESSION_USER_ID);
    expect(JSON.stringify(mockChatCompletion.mock.calls[0])).not.toContain(OTHER_USER_ID);
  });

  it('T3: 400s on a missing prompt without calling the LLM', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ plugins: [] }));

    expect(res.status).toBe(400);
    expect(mockChatCompletion).not.toHaveBeenCalled();
  });
});
