/**
 * Argument validation for the release smoke (R10 SM-1: SM-FR4, R10-SA5,
 * R10-SA8, AC-3a, AC-7). Pure: no network.
 */

import { parseArgs, parseBaseUrl } from '../args';

const SHA = 'da535b53fda9b191d0b96acd740b203aace26cf3';
const BASE = 'https://smoke-target.example.com';

function valid(extra: string[] = []): string[] {
  return [`--base-url=${BASE}`, `--expect-sha=${SHA}`, '--expect-env=staging', ...extra];
}

function errorOf(argv: string[], env: { SMOKE_BOOKING_PATH?: string } = {}): string {
  const result = parseArgs(argv, env);
  if (result.ok) throw new Error('expected a usage error');
  return result.error;
}

describe('parseArgs: required arguments', () => {
  it('accepts the three required flags and derives the 7-character prefix', () => {
    const result = parseArgs(valid(), {});
    expect(result).toEqual({
      ok: true,
      options: {
        baseUrl: BASE,
        expectSha: SHA,
        expectShortSha: 'da535b5',
        expectEnv: 'staging',
        bookingPath: null,
      },
    });
  });

  it('accepts the space-separated form too', () => {
    const result = parseArgs(['--base-url', BASE, '--expect-sha', SHA, '--expect-env', 'production'], {});
    expect(result.ok && result.options.expectEnv).toBe('production');
  });

  it('rejects no arguments at all', () => {
    expect(errorOf([])).toMatch(/--base-url is required/);
  });

  it('rejects a missing --expect-sha', () => {
    expect(errorOf([`--base-url=${BASE}`, '--expect-env=staging'])).toMatch(/--expect-sha is required/);
  });

  it('AC-3a: rejects a missing --expect-env', () => {
    expect(errorOf([`--base-url=${BASE}`, `--expect-sha=${SHA}`])).toMatch(/--expect-env is required/);
  });

  it('rejects a flag with no value', () => {
    expect(errorOf([`--base-url=${BASE}`, '--expect-sha', '--expect-env=staging'])).toMatch(/--expect-sha needs a value/);
    expect(errorOf([...valid(), '--booking-path='])).toMatch(/--booking-path needs a value/);
  });

  it('rejects unknown flags, including --json (not built: R10-SA11, SM-2 ruling)', () => {
    expect(errorOf([...valid(), '--json'])).toMatch(/Unknown option --json/);
  });

  it('rejects a positional argument and a repeated flag', () => {
    expect(errorOf([...valid(), 'extra'])).toMatch(/positional/);
    expect(errorOf([...valid(), '--expect-env=production'])).toMatch(/more than once/);
  });
});

describe('parseArgs: --expect-sha (R10-SA5)', () => {
  it('lower-cases and keeps the full value, comparing by its first 7 characters', () => {
    const result = parseArgs([`--base-url=${BASE}`, '--expect-sha=DA535B5', '--expect-env=staging'], {});
    expect(result.ok && result.options.expectSha).toBe('da535b5');
    expect(result.ok && result.options.expectShortSha).toBe('da535b5');
  });

  it.each([
    ['fewer than 7 characters', 'da535b'],
    ['more than 40 characters', `${SHA}0`],
    ['non-hex characters', 'da535bz'],
  ])('rejects %s', (_label, sha) => {
    expect(errorOf([`--base-url=${BASE}`, `--expect-sha=${sha}`, '--expect-env=staging'])).toMatch(
      /7 to 40 hex characters/,
    );
  });
});

describe('parseArgs: --expect-env (R10-SA5)', () => {
  it('rejects an environment the smoke does not accept', () => {
    expect(errorOf([`--base-url=${BASE}`, `--expect-sha=${SHA}`, '--expect-env=preview'])).toMatch(
      /staging or production/,
    );
  });

  it('allows local only against http://localhost', () => {
    expect(errorOf([`--base-url=${BASE}`, `--expect-sha=${SHA}`, '--expect-env=local'])).toMatch(/http:\/\/localhost/);
    const result = parseArgs(['--base-url=http://localhost:3000', `--expect-sha=${SHA}`, '--expect-env=local'], {});
    expect(result.ok && result.options.baseUrl).toBe('http://localhost:3000');
  });
});

describe('parseBaseUrl (SM-FR4)', () => {
  it('normalises a trailing slash away', () => {
    expect(parseBaseUrl(`${BASE}/`)).toEqual({ ok: true, origin: BASE, isLocalhost: false });
  });

  it.each([
    ['not a URL', 'smoke-target'],
    ['plain http to a remote host', 'http://smoke-target.example.com'],
    ['credentials', 'https://user:pass@smoke-target.example.com'],
    ['a query', 'https://smoke-target.example.com/?x=1'],
    ['an empty query', 'https://smoke-target.example.com/?'],
    ['a fragment', 'https://smoke-target.example.com/#top'],
    ['a path', 'https://smoke-target.example.com/api'],
    ['another scheme', 'ftp://smoke-target.example.com'],
  ])('rejects %s', (_label, raw) => {
    expect(parseBaseUrl(raw).ok).toBe(false);
  });

  it('never echoes the rejected value (it may hold credentials)', () => {
    const error = errorOf(['--base-url=https://user:s3cret@smoke-target.example.com', `--expect-sha=${SHA}`, '--expect-env=staging']);
    expect(error).not.toContain('s3cret');
    expect(error).not.toContain('smoke-target');
  });
});

describe('parseArgs: --booking-path (R10-SA8)', () => {
  it('accepts the allowed shape from the flag', () => {
    const result = parseArgs(valid(['--booking-path=/c/Abc_12-x/book']), {});
    expect(result.ok && result.options.bookingPath).toBe('/c/Abc_12-x/book');
  });

  it('reads SMOKE_BOOKING_PATH when the flag is absent, and the flag wins over it', () => {
    const fromEnv = parseArgs(valid(), { SMOKE_BOOKING_PATH: '/c/fromenv/book' });
    expect(fromEnv.ok && fromEnv.options.bookingPath).toBe('/c/fromenv/book');
    const flagWins = parseArgs(valid(['--booking-path=/c/fromflag/book']), { SMOKE_BOOKING_PATH: '/c/fromenv/book' });
    expect(flagWins.ok && flagWins.options.bookingPath).toBe('/c/fromflag/book');
  });

  it('treats a blank env var as absent', () => {
    const result = parseArgs(valid(), { SMOKE_BOOKING_PATH: '  ' });
    expect(result.ok && result.options.bookingPath).toBeNull();
  });

  it.each([
    '/go/abc',
    '/book/manage/token123',
    '/api/cron/anything',
    '/c/abc/book/',
    '/c/abc/book?x=1',
    '/c/../book',
    '/c//book',
    `/c/${'a'.repeat(65)}/book`,
    'https://elsewhere.example.com/c/abc/book',
  ])('rejects %s', (path) => {
    expect(errorOf(valid([`--booking-path=${path}`]))).toMatch(/\/c\/<code>\/book/);
  });

  it('rejects a bad shape from the env var too', () => {
    expect(errorOf(valid(), { SMOKE_BOOKING_PATH: '/go/abc' })).toMatch(/\/c\/<code>\/book/);
  });
});
