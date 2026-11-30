/**
 * Issue reporting slice 1.2b: the submit rules (workplan §4, §6, §7.3 with SA
 * RC-1, RC-3, Q6). U-12 and U-13.
 *
 * Pure: no database, no network. The environment is passed as a source
 * object, so process.env is never touched.
 *
 * No backslash escape appears in this file: control characters are built with
 * String.fromCharCode.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISSUE_REPORT_RATE_LIMIT_ROUTE,
  ISSUE_REPORT_RATE_LIMITS,
  ISSUE_REPORT_SUBMIT_CODES,
  ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES,
  hasControlCharacter,
  issueReportEnvironment,
  issueReportSubmitBodySchema,
} from '@/lib/business-os/issue-reports/issueReportSubmit';
import {
  ISSUE_REPORT_ENVIRONMENT_PATTERN,
  ISSUE_REPORT_MESSAGE_MAX_LENGTH,
  ISSUE_REPORT_MESSAGE_MIN_LENGTH,
  ISSUE_REPORT_PAGE_MAX_LENGTH,
} from '@/lib/business-os/issue-reports/issueReportModel';
import { DEPLOYMENT_ROLE_IDS } from '@/lib/validation/app-version-schema';

const ch = (code: number) => String.fromCharCode(code);
const NUL = ch(0);
const ASTRAL = String.fromCodePoint(0x1f600); // one code point, two UTF-16 units
const PAGE = '/business-os/crm';
const parse = (body: unknown) => issueReportSubmitBodySchema.safeParse(body);
const valid = (overrides: Record<string, unknown> = {}) => ({ message: 'The invoice total is wrong', page: PAGE, ...overrides });

describe('the body schema: message (U-13, CO-2, CO-4)', () => {
  it.each([
    [ISSUE_REPORT_MESSAGE_MIN_LENGTH - 1, false],
    [ISSUE_REPORT_MESSAGE_MIN_LENGTH, true],
    [ISSUE_REPORT_MESSAGE_MAX_LENGTH, true],
    [ISSUE_REPORT_MESSAGE_MAX_LENGTH + 1, false],
  ])('%i code points after trim: accepted %p', (length, accepted) => {
    expect(parse(valid({ message: `  ${'a'.repeat(length)}  ` })).success).toBe(accepted);
  });

  it('counts code points, not UTF-16 units: 5,000 astral characters pass, 5,001 fail', () => {
    expect(parse(valid({ message: ASTRAL.repeat(ISSUE_REPORT_MESSAGE_MAX_LENGTH) })).success).toBe(true);
    expect(parse(valid({ message: ASTRAL.repeat(ISSUE_REPORT_MESSAGE_MAX_LENGTH + 1) })).success).toBe(false);
    expect(parse(valid({ message: ASTRAL.repeat(5) })).success).toBe(false);
  });

  it('trims the ends and stores the trimmed text, keeping inner line breaks and tabs', () => {
    const inner = `line one${ch(10)}${ch(9)}line two`;
    const result = parse(valid({ message: `${ch(10)}  ${inner}  ${ch(13)}${ch(10)}` }));
    expect(result.success && result.data.message).toBe(inner);
  });

  it('a whitespace-only message is refused (CO-4)', () => {
    expect(parse(valid({ message: '          ' })).success).toBe(false);
    expect(parse(valid({ message: `${ch(10)}${ch(9)}${' '.repeat(20)}${ch(10)}` })).success).toBe(false);
  });

  it('a padded short message is refused; a padded 10-character one is stored as the 10 characters', () => {
    expect(parse(valid({ message: '   short   ' })).success).toBe(false);
    const result = parse(valid({ message: '  0123456789  ' }));
    expect(result.success && result.data.message).toBe('0123456789');
  });

  it('NUL anywhere in the message is refused, even at the trimmed ends (CO-2)', () => {
    expect(parse(valid({ message: `The invoice${NUL} total is wrong` })).success).toBe(false);
    expect(parse(valid({ message: `${NUL}The invoice total is wrong` })).success).toBe(false);
  });

  it('a non-string or missing message is refused', () => {
    expect(parse({ page: PAGE }).success).toBe(false);
    expect(parse(valid({ message: 12345678901 })).success).toBe(false);
    expect(parse(valid({ message: null })).success).toBe(false);
  });
});

describe('the body schema: page (U-13, SA RC-1)', () => {
  it.each([
    ['no leading slash', 'business-os/crm'],
    ['a leading space', ' /business-os/crm'],
    ['a query string', '/business-os/crm?x=1'],
    ['a fragment', '/business-os/crm#top'],
    ['513 code points', `/${'a'.repeat(ISSUE_REPORT_PAGE_MAX_LENGTH)}`],
    ['empty', ''],
  ])('refuses %s', (_name, page) => {
    expect(parse(valid({ page })).success).toBe(false);
  });

  it('accepts exactly 512 code points', () => {
    expect(parse(valid({ page: `/${'a'.repeat(ISSUE_REPORT_PAGE_MAX_LENGTH - 1)}` })).success).toBe(true);
  });

  it('refuses every control character, 0 to 31 and 127 (RC-1)', () => {
    const codes = [...Array.from({ length: 32 }, (_v, i) => i), 127];
    for (const code of codes) {
      expect([code, parse(valid({ page: `/business-os/${ch(code)}crm` })).success]).toEqual([code, false]);
    }
  });

  it('accepts 32, 126 and the code points above the C1 range (the control range ends where it should)', () => {
    // Slice 1.3b (SA 1.3 RC-10): 128 to 159 (C1) are now refused by the shared
    // invisible code point table, so 160 is the first accepted code above 126.
    for (const code of [32, 126, 160, 0x5d0]) {
      expect([code, parse(valid({ page: `/business-os/${ch(code)}` })).success]).toEqual([code, true]);
    }
  });

  it('refuses the invisible and direction-changing code points of the shared table in page (slice 1.3b, RC-10)', () => {
    for (const code of [0x80, 0x9f, 0x61c, 0x200b, 0x200f, 0x2028, 0x2029, 0x202e, 0x2060, 0x2066, 0x2069, 0xfeff]) {
      expect([code, parse(valid({ page: `/business-os/${ch(code)}crm` })).success]).toEqual([code, false]);
    }
  });

  it('a right-to-left mark in the message is still accepted (RC-10 checks the page only)', () => {
    const result = parse(valid({ message: `The invoice ${ch(0x200f)}total${ch(0x200f)} is wrong` }));
    expect(result.success).toBe(true);
  });

  it('hasControlCharacter finds a control character at any position and passes ordinary text', () => {
    expect(hasControlCharacter('')).toBe(false);
    expect(hasControlCharacter('/business-os/crm')).toBe(false);
    expect(hasControlCharacter(`${ch(127)}/x`)).toBe(true);
    expect(hasControlCharacter(`/x${ch(31)}`)).toBe(true);
    expect(hasControlCharacter(`/${ASTRAL}`)).toBe(false);
  });
});

describe('the body schema: strictness and the hint (CR-1, CR-2)', () => {
  it.each(['userId', 'user_id', 'area', 'environment', 'email', 'to', 'recipient', 'reference', 'status', 'id'])(
    'refuses an unknown key %s',
    (key) => {
      expect(parse(valid({ [key]: 'x' })).success).toBe(false);
    }
  );

  it.each(['bug', 'support', 'feature', null, undefined])('accepts the hint %p', (categoryHint) => {
    expect(parse(valid({ categoryHint })).success).toBe(true);
  });

  it.each(['other', 'BUG', '', 1])('refuses the hint %p', (categoryHint) => {
    expect(parse(valid({ categoryHint })).success).toBe(false);
  });

  it('refuses an array, a string and null as the body', () => {
    expect(parse([]).success).toBe(false);
    expect(parse('message').success).toBe(false);
    expect(parse(null).success).toBe(false);
  });
});

describe('limits, route key and codes (U-13, SA RC-3, QA EC-1)', () => {
  it('5 per hour and 20 per UTC day', () => {
    expect(ISSUE_REPORT_RATE_LIMITS).toEqual({
      hourly: { limit: 5, windowSeconds: 3600 },
      daily: { limit: 20, windowSeconds: 86400 },
    });
  });

  it('the limiter route is a fixed lower-case slug', () => {
    expect(ISSUE_REPORT_RATE_LIMIT_ROUTE).toBe('issue-report-submit');
  });

  it('the body cap is 64 KiB', () => {
    expect(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES).toBe(65536);
  });

  it('the codes are stable (the 1.5 form translates them)', () => {
    expect(ISSUE_REPORT_SUBMIT_CODES).toEqual({
      INVALID_INPUT: 'invalid_input',
      UNAUTHORIZED: 'unauthorized',
      NOT_FOUND: 'not_found',
      PAYLOAD_TOO_LARGE: 'payload_too_large',
      RATE_LIMITED: 'issue_report_rate_limited',
      NOT_STORED: 'issue_report_not_stored',
      INTERNAL_ERROR: 'internal_error',
    });
  });
});

describe('issueReportEnvironment (U-12, SA Q6)', () => {
  it('every deployment role matches the environment CHECK pattern', () => {
    expect(DEPLOYMENT_ROLE_IDS).toHaveLength(6);
    for (const role of DEPLOYMENT_ROLE_IDS) expect([role, ISSUE_REPORT_ENVIRONMENT_PATTERN.test(role)]).toEqual([role, true]);
  });

  it.each([
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'production' }, 'production'],
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }, 'staging'],
    [{ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }, 'staging'],
    [{ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feature/x' }, 'preview'],
    [{ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'production' }, 'unknown'],
    [{ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feature/x' }, 'unknown'],
    [{ VERCEL_ENV: 'development' }, 'development'],
    [{ NODE_ENV: 'development' }, 'local'],
    [{ VERCEL_ENV: 'something-else' }, 'unknown'],
  ])('%p is stored as %s', (source, expected) => {
    const role = issueReportEnvironment(source);
    expect(role).toBe(expected);
    expect(ISSUE_REPORT_ENVIRONMENT_PATTERN.test(role)).toBe(true);
  });

  it('never throws', () => {
    const hostile = {} as Record<string, string>;
    Object.defineProperty(hostile, 'VERCEL_ENV', {
      get() {
        throw new Error('boom');
      },
    });
    expect(issueReportEnvironment(hostile)).toBe('unknown');
  });
});

describe('module hygiene', () => {
  it('is server-only and holds no backslash (Tailwind scans lib/)', () => {
    const source = readFileSync(join(__dirname, '..', 'issueReportSubmit.ts'), 'utf8');
    expect(source).toContain("import 'server-only';");
    expect(source.includes(String.fromCharCode(92))).toBe(false);
  });
});
