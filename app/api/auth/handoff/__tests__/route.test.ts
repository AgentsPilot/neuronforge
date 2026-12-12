/**
 * /api/auth/handoff — its CORS behaviour after moving onto lib/security/cors.ts.
 *
 * The marketing site is the one origin allowed to call this route. It must keep
 * the same headers it had before (Max-Age 600, the exact allow-headers list,
 * Vary: Origin). The one change: an unknown origin gets no allow-origin header,
 * where it used to get 'null'. See V6_CORS_WILDCARD_REMOVAL_WORKPLAN (SA condition 2).
 * Supabase and the logger are mocked; nothing reaches the network.
 */

import { NextRequest } from 'next/server';

const MARKETING = 'https://marketing.example';

const mockGetUser = jest.fn();
const mockInsert = jest.fn();

jest.mock('@/lib/utils/origins', () => ({ marketingOrigin: () => MARKETING }));

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: (token: string) => mockGetUser(token) } }),
}));

jest.mock('@/lib/supabaseServer', () => ({
  supabaseServer: { from: () => ({ insert: (row: unknown) => mockInsert(row) }) },
}));

jest.mock('@/lib/logger', () => {
  const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const child = () => ({ ...log, child });
  return { createLogger: () => ({ ...log, child }) };
});

import { OPTIONS, POST } from '@/app/api/auth/handoff/route';

const ACAO = 'Access-Control-Allow-Origin';
const URL = 'http://localhost/api/auth/handoff';

function preflight(origin?: string): NextRequest {
  return new NextRequest(URL, { method: 'OPTIONS', headers: origin === undefined ? {} : { origin } });
}

function post(origin?: string, token = 'good-token'): NextRequest {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (origin !== undefined) headers.origin = origin;
  return new NextRequest(URL, { method: 'POST', headers });
}

beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  mockInsert.mockReset().mockResolvedValue({ error: null });
});

describe('OPTIONS /api/auth/handoff', () => {
  it('echoes the marketing origin, with the same headers as before', async () => {
    const res = await OPTIONS(preflight(MARKETING));
    expect(res.status).toBe(204);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
    expect(res.headers.get('Access-Control-Max-Age')).toBe('600');
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('authorization, content-type, x-correlation-id');
    expect(res.headers.get('Vary')).toBe('Origin');
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull();
  });

  it.each([['a foreign origin', 'https://evil.example'], ['Origin: null', 'null']])(
    'sends no allow-origin header for %s (it used to send "null")',
    async (_label, origin) => {
      const res = await OPTIONS(preflight(origin));
      expect(res.headers.get(ACAO)).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');
    }
  );
});

describe('POST /api/auth/handoff', () => {
  it('mints a code for the marketing origin, with CORS headers on the reply', async () => {
    const res = await POST(post(MARKETING));
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it.each([['a foreign origin', 'https://evil.example'], ['Origin: null', 'null']])(
    'refuses %s with 403, Vary and no allow-origin, before reading the token',
    async (_label, origin) => {
      const res = await POST(post(origin));
      expect(res.status).toBe(403);
      expect(res.headers.get(ACAO)).toBeNull();
      expect(res.headers.get('Vary')).toBe('Origin');
      expect(mockGetUser).not.toHaveBeenCalled();
      expect(mockInsert).not.toHaveBeenCalled();
    }
  );

  it('lets a request with no Origin past the origin check', async () => {
    const res = await POST(post(undefined));
    expect(res.status).toBe(200);
    expect(res.headers.get(ACAO)).toBeNull();
  });

  it('H5: a 401 from the marketing origin still carries the CORS headers', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: new Error('bad token') });
    const res = await POST(post(MARKETING, 'bad-token'));
    expect(res.status).toBe(401);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
  });

  it('H5: a 500 from the marketing origin still carries the CORS headers', async () => {
    mockInsert.mockResolvedValue({ error: new Error('db down') });
    const res = await POST(post(MARKETING));
    expect(res.status).toBe(500);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
  });
});
