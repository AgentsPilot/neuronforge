/**
 * Identity lock for POST /api/v6/generate-semantic-grounded (identity sweep
 * row 18, SA Q2).
 *
 * The route requires a session. The `userId` body field, which used to be
 * required and was never read, is gone: a body without it proceeds, and a body
 * with it is accepted and the field ignored.
 *
 * Every pipeline seam is mocked: this suite tests the HTTP boundary only.
 */

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockGetInstance = jest.fn();
jest.mock('@/lib/server/plugin-manager-v2', () => ({
  PluginManagerV2: { getInstance: () => mockGetInstance() },
}));

const mockDeterminePathway = jest.fn();
const mockExplainPathway = jest.fn();
jest.mock('@/lib/agentkit/v6/utils/PathwayDetector', () => ({
  determineV6Pathway: (...a: unknown[]) => mockDeterminePathway(...a),
  explainPathwayDecision: (...a: unknown[]) => mockExplainPathway(...a),
}));

const mockGenerate = jest.fn();
jest.mock('@/lib/agentkit/v6/semantic-plan/SemanticPlanGenerator', () => ({
  SemanticPlanGenerator: jest.fn().mockImplementation(() => ({
    generate: (...a: unknown[]) => mockGenerate(...a),
  })),
}));

jest.mock('@/lib/agentkit/v6/semantic-plan/grounding/GroundingEngine', () => ({
  GroundingEngine: jest.fn(),
}));

jest.mock('@/lib/agentkit/v6/ambiguity-detection', () => ({
  detectAmbiguities: jest.fn(),
}));

jest.mock('@/lib/agentkit/v6/requirements/HardRequirementsExtractor', () => ({
  HardRequirementsExtractor: jest.fn(),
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

import { NextRequest } from 'next/server';

import * as groundedRoute from '@/app/api/v6/generate-semantic-grounded/route';

const { POST } = groundedRoute;

const SESSION_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const ENHANCED_PROMPT = { specifics: { services_involved: ['google-mail'] } };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/v6/generate-semantic-grounded', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const ORIGINAL_ENV = process.env.NODE_ENV;

afterEach(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_ENV;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetInstance.mockResolvedValue({ getAvailablePlugins: () => ({}) });
  mockDeterminePathway.mockResolvedValue('fast');
  mockExplainPathway.mockResolvedValue({ reason: 'known services', details: [] });
});

describe('POST /api/v6/generate-semantic-grounded: identity is the session user', () => {
  it('T1: 401s with no session even when the body and header name a user, and runs nothing', async () => {
    mockGetUser.mockResolvedValue(null);

    const res = await POST(
      post({ enhanced_prompt: ENHANCED_PROMPT, userId: OTHER_USER_ID }, { 'x-user-id': OTHER_USER_ID })
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' });
    expect(mockGetInstance).not.toHaveBeenCalled();
    expect(mockDeterminePathway).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('T1b: with no session, an invalid or malformed body is still a 401, so the session check runs before validation (QA EC-2)', async () => {
    mockGetUser.mockResolvedValue(null);

    const missingPrompt = await POST(post({ userId: OTHER_USER_ID }));
    expect(missingPrompt.status).toBe(401);
    expect(await missingPrompt.json()).toEqual({ success: false, error: 'Unauthorized' });

    const malformed = await POST(
      new NextRequest('http://localhost/api/v6/generate-semantic-grounded', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      })
    );
    expect(malformed.status).toBe(401);

    expect(mockGetInstance).not.toHaveBeenCalled();
    expect(mockDeterminePathway).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('T2a: a signed-in body WITHOUT userId proceeds (the field is no longer required)', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ enhanced_prompt: ENHANCED_PROMPT }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.pathway).toBe('fast');
    expect(mockDeterminePathway).toHaveBeenCalledTimes(1);
  });

  it('T2b: a signed-in body WITH a userId is accepted and the id is ignored', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ enhanced_prompt: ENHANCED_PROMPT, userId: OTHER_USER_ID }));

    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain(OTHER_USER_ID);
  });

  it('T3: 400s on a missing enhanced_prompt without running the pipeline', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });

    const res = await POST(post({ userId: OTHER_USER_ID }));

    expect(res.status).toBe(400);
    expect(mockDeterminePathway).not.toHaveBeenCalled();
  });

  it('T5: a thrown pipeline error is a 500 with no details or stack outside development (SA C1)', async () => {
    mockGetUser.mockResolvedValue({ id: SESSION_USER_ID });
    mockGetInstance.mockRejectedValue(new Error('internal pipeline detail'));

    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const prod = await POST(post({ enhanced_prompt: ENHANCED_PROMPT }));
    expect(prod.status).toBe(500);
    const prodJson = await prod.json();
    expect(prodJson).toEqual({ success: false, error: 'Failed to generate semantic grounded plan' });
    expect(JSON.stringify(prodJson)).not.toContain('internal pipeline detail');

    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    const dev = await POST(post({ enhanced_prompt: ENHANCED_PROMPT }));
    expect(dev.status).toBe(500);
    const devJson = await dev.json();
    expect(devJson.details).toBe('internal pipeline detail');
    expect(typeof devJson.stack).toBe('string');
  });

  it('T4: the route exports no OPTIONS handler, so it grants no cross-origin access', () => {
    // It used to answer preflights with a wildcard origin (and once advertised an
    // x-user-id header). Nobody calls it cross-origin, so the handler is gone and
    // Next answers OPTIONS itself, with no CORS headers.
    expect((groundedRoute as Record<string, unknown>).OPTIONS).toBeUndefined();
  });
});
