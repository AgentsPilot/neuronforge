/**
 * Unit tests for the shared CORS helper (lib/security/cors.ts), rules H1–H5.
 * See docs/workplans/V6_CORS_WILDCARD_REMOVAL_WORKPLAN.md.
 */

import { NextResponse } from 'next/server';
import {
  corsHeaders,
  corsPreflight,
  isAllowedOrigin,
  withCors,
  type CorsPolicy,
} from '@/lib/security/cors';

const MARKETING = 'https://marketing.example';
const ACAO = 'Access-Control-Allow-Origin';

const policy: CorsPolicy = {
  allowedOrigins: [MARKETING],
  methods: 'POST, OPTIONS',
  allowHeaders: 'authorization, content-type',
  maxAgeSeconds: 600,
};

function req(origin?: string): Request {
  return new Request('http://localhost/api/x', {
    method: 'POST',
    headers: origin === undefined ? {} : { origin },
  });
}

describe('corsHeaders', () => {
  it('H2: echoes a listed origin', () => {
    expect(corsHeaders(req(MARKETING), policy)[ACAO]).toBe(MARKETING);
  });

  it.each([
    ['a foreign origin', 'https://evil.example'],
    ['Origin: null (sandboxed iframe, data: page)', 'null'],
    ['a prefix of the listed origin', 'https://marketing.example.evil.example'],
    ['the listed origin with a trailing slash', `${MARKETING}/`],
    ['the listed origin on another scheme', 'http://marketing.example'],
  ])('H2: sets no allow-origin header for %s', (_label, origin) => {
    expect(corsHeaders(req(origin), policy)).not.toHaveProperty(ACAO);
  });

  it('H2: sets no allow-origin header when the request has no Origin', () => {
    expect(corsHeaders(req(), policy)).not.toHaveProperty(ACAO);
  });

  it('H3: always sets Vary: Origin, listed or not', () => {
    expect(corsHeaders(req(MARKETING), policy).Vary).toBe('Origin');
    expect(corsHeaders(req('https://evil.example'), policy).Vary).toBe('Origin');
  });

  it('H4: never sets Allow-Credentials', () => {
    expect(corsHeaders(req(MARKETING), policy)).not.toHaveProperty('Access-Control-Allow-Credentials');
  });

  it('passes methods, headers and max-age through; omits max-age when unset', () => {
    const h = corsHeaders(req(MARKETING), policy);
    expect(h['Access-Control-Allow-Methods']).toBe('POST, OPTIONS');
    expect(h['Access-Control-Allow-Headers']).toBe('authorization, content-type');
    expect(h['Access-Control-Max-Age']).toBe('600');

    const { maxAgeSeconds: _omit, ...noMaxAge } = policy;
    expect(corsHeaders(req(MARKETING), noMaxAge)).not.toHaveProperty('Access-Control-Max-Age');
  });
});

describe('H1: a policy cannot be a wildcard or a malformed origin', () => {
  it.each([
    ['a wildcard', '*'],
    ['null', 'null'],
    ['a trailing slash', `${MARKETING}/`],
    ['a path', `${MARKETING}/login`],
    ['no scheme', 'marketing.example'],
    ['an empty string', ''],
  ])('throws for %s', (_label, origin) => {
    const bad = { ...policy, allowedOrigins: [origin] };
    expect(() => corsHeaders(req(MARKETING), bad)).toThrow();
    expect(() => isAllowedOrigin(req(MARKETING), bad)).toThrow();
  });

  it('throws for an empty list', () => {
    expect(() => corsHeaders(req(), { ...policy, allowedOrigins: [] })).toThrow();
  });

  it('accepts a port', () => {
    const local = { ...policy, allowedOrigins: ['http://localhost:3001'] };
    expect(corsHeaders(req('http://localhost:3001'), local)[ACAO]).toBe('http://localhost:3001');
  });
});

describe('corsPreflight', () => {
  it('answers 204 with the headers for a listed origin', () => {
    const res = corsPreflight(req(MARKETING), policy);
    expect(res.status).toBe(204);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
    expect(res.headers.get('Vary')).toBe('Origin');
  });

  it('answers 204 with no allow-origin for a foreign origin', () => {
    const res = corsPreflight(req('https://evil.example'), policy);
    expect(res.status).toBe(204);
    expect(res.headers.get(ACAO)).toBeNull();
  });
});

describe('isAllowedOrigin', () => {
  it('allows no Origin and a listed Origin; refuses anything else', () => {
    expect(isAllowedOrigin(req(), policy)).toBe(true);
    expect(isAllowedOrigin(req(MARKETING), policy)).toBe(true);
    expect(isAllowedOrigin(req('https://evil.example'), policy)).toBe(false);
    expect(isAllowedOrigin(req('null'), policy)).toBe(false);
    expect(isAllowedOrigin(req(''), policy)).toBe(false);
  });
});

describe('H5: withCors adds the headers to a response built elsewhere', () => {
  it('adds them to an error response, e.g. a rate-limit 429', () => {
    const limited = NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    const res = withCors(limited, req(MARKETING), policy);
    expect(res).toBe(limited);
    expect(res.status).toBe(429);
    expect(res.headers.get(ACAO)).toBe(MARKETING);
    expect(res.headers.get('Vary')).toBe('Origin');
  });

  it('adds no allow-origin for a foreign origin', () => {
    const res = withCors(NextResponse.json({}, { status: 403 }), req('https://evil.example'), policy);
    expect(res.headers.get(ACAO)).toBeNull();
    expect(res.headers.get('Vary')).toBe('Origin');
  });
});
