/**
 * POST /api/business-os/issue-reports (issue reporting slice 1.2b; workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_2_WORKPLAN.md §14 R-1 to R-27, with the
 * 1.1b carry-overs CO-1 to CO-4 and SA D-1).
 *
 * Slice 1.3b (BUSINESS_OS_ISSUE_REPORTING_SLICE_1_3_WORKPLAN.md §10.1, §10.2,
 * §18.6; CO-3): the store is `createWithSupportEmail` (the report and its
 * support-email outbox row in one transaction), so R-3, R-4, R-9, R-20, R-24
 * and R-25 moved to it and `create` is referenced nowhere. RC-10: every range
 * of the shared invisible code point table is refused in `page` (a 400 before
 * anything is counted or stored), while a Hebrew message holding a right-to-
 * left mark is still accepted.
 *
 * Mocked at their seams: the session (`getUser`), the flag, the account
 * limiter, the repository, the bounded audit flush and the logger. No
 * database, no network. The schema, the area map and the environment reader
 * are the real modules.
 *
 * No backslash escape appears in this file: NUL is built with
 * String.fromCharCode.
 */

import { NextRequest } from 'next/server';

const USER = { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', email: 'owner@example.com' };
const OTHER = '99999999-9999-4999-8999-999999999999';
const REPORT_ID = '33333333-3333-4333-8333-333333333333';
const REFERENCE = 'R-7K3M9Q2X';
const MESSAGE_SENTINEL = 'SENTINEL-MESSAGE-the-invoice-total-is-wrong';
const PAGE_SENTINEL = '/business-os/crm/contacts/SENTINEL-PAGE';
const DB_SENTINEL = 'SENTINEL-DB-relation-detail-xyz';
const NUL = String.fromCharCode(0);

const mockGetUser = jest.fn();
jest.mock('@/lib/auth', () => ({ getUser: () => mockGetUser() }));

const mockFlag = jest.fn();
jest.mock('@/lib/utils/featureFlags', () => ({ isIssueReportingEnabled: () => mockFlag() }));

// User side (workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md, SA Q-S3,
// RC-8): the pilot lists and the context builder, mocked at their modules.
const mockOpenFor = jest.fn();
const mockContextOpenFor = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportAccess', () => ({
  isIssueReportingOpenFor: (...a: unknown[]) => mockOpenFor(...a),
  isIssueReportContextOpenFor: (...a: unknown[]) => mockContextOpenFor(...a),
}));
const mockBuildContext = jest.fn();
jest.mock('@/lib/business-os/issue-reports/issueReportServerContext', () => ({
  buildIssueReportStoredContext: (...a: unknown[]) => mockBuildContext(...a),
}));

const mockRateLimitAccount = jest.fn();
jest.mock('@/lib/security/rateLimit', () => ({
  rateLimitAccount: (...a: unknown[]) => mockRateLimitAccount(...a),
}));

const mockStore = jest.fn();
jest.mock('@/lib/repositories/IssueReportRepository', () => ({
  // Slice 1.3b (SA Q4): the only write method. `create` no longer exists, so a
  // route that still called it would throw and fail every happy-path test.
  issueReportRepository: { createWithSupportEmail: (...a: unknown[]) => mockStore(...a) },
}));

const mockLogAndFlush = jest.fn();
jest.mock('@/lib/audit/boundedAuditFlush', () => ({ logAndFlush: (...a: unknown[]) => mockLogAndFlush(...a) }));

jest.mock('@/lib/logger', () => {
  const calls: Array<{ level: string; args: unknown[] }> = [];
  const childArgs: unknown[] = [];
  const child: Record<string, unknown> = {};
  for (const level of ['info', 'warn', 'error', 'debug']) child[level] = (...args: unknown[]) => calls.push({ level, args });
  child.child = () => child;
  const root = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: (bindings: unknown) => {
      childArgs.push(bindings);
      return child;
    },
  };
  return { createLogger: () => root, __calls: calls, __childArgs: childArgs, __root: root };
});
const loggerMock = jest.requireMock('@/lib/logger') as {
  __calls: Array<{ level: string; args: unknown[] }>;
  __childArgs: unknown[];
  __root: Record<string, jest.Mock>;
};

import { readFileSync } from 'fs';
import { join } from 'path';
import { POST } from '../route';
import { AUDIT_EVENTS } from '@/lib/audit/events';
import { ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES } from '@/lib/business-os/issue-reports/issueReportInvisibleCodePoints';
import {
  ISSUE_REPORT_RATE_LIMIT_ROUTE,
  ISSUE_REPORT_RATE_LIMITS,
  ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES,
} from '@/lib/business-os/issue-reports/issueReportSubmit';

const env = process.env as Record<string, string | undefined>;
const ENV_NAMES = ['NODE_ENV', 'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF'] as const;
const savedEnv: Record<string, string | undefined> = {};

const URL = 'http://localhost/api/business-os/issue-reports';

function postRaw(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(URL, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
}
function post(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return postRaw(JSON.stringify(body), headers);
}
const validBody = (overrides: Record<string, unknown> = {}) => ({
  message: MESSAGE_SENTINEL,
  categoryHint: 'bug',
  page: PAGE_SENTINEL,
  ...overrides,
});

const allowed = (retryAfterSeconds = 1800) => ({ allowed: true, hits: 1, degraded: false, retryAfterSeconds });
const refused = (retryAfterSeconds: number, hits = 6) => ({ allowed: false, hits, degraded: false, retryAfterSeconds });

function storedRow(input: Record<string, unknown>) {
  return {
    id: REPORT_ID,
    user_id: input.userId,
    reference: REFERENCE,
    message: input.message,
    category_hint: input.categoryHint ?? null,
    page: input.page,
    area: input.area ?? null,
    environment: input.environment,
    status: 'submitted',
    closed_reason: null,
    context: null,
    screenshot_path: null,
    problem_id: null,
    created_at: '2026-11-29T10:00:00.000Z',
    updated_at: '2026-11-29T10:00:00.000Z',
  };
}

async function read(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
  for (const name of ENV_NAMES) savedEnv[name] = env[name];
  delete env.VERCEL_ENV;
  delete env.VERCEL_GIT_COMMIT_REF;
  env.NODE_ENV = 'test';
  jest.clearAllMocks();
  loggerMock.__calls.length = 0;
  loggerMock.__childArgs.length = 0;
  mockFlag.mockReturnValue(true);
  mockGetUser.mockResolvedValue(USER);
  mockRateLimitAccount.mockResolvedValue(allowed());
  mockStore.mockImplementation(async (input: Record<string, unknown>) => ({ data: storedRow(input), error: null }));
  mockLogAndFlush.mockResolvedValue(undefined);
  mockOpenFor.mockReturnValue(true);
  mockContextOpenFor.mockReturnValue(true);
  mockBuildContext.mockImplementation(async ({ browser }: { browser: Record<string, unknown> }) => ({ ...browser, appVersion: 'abc1234' }));
});

afterEach(() => {
  for (const name of ENV_NAMES) {
    if (savedEnv[name] === undefined) delete env[name];
    else env[name] = savedEnv[name];
  }
});

describe('gates: flag and session', () => {
  it('R-1 flag off: 404 not_found; the session, the limiter and the repository are never touched', async () => {
    mockFlag.mockReturnValue(false);
    const response = await POST(post(validBody()));
    expect(response.status).toBe(404);
    expect(await read(response)).toEqual({ success: false, code: 'not_found', error: 'Not found' });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('R-2 no session: 401 unauthorized; the limiter and the repository are never called', async () => {
    mockGetUser.mockResolvedValue(null);
    const response = await POST(post(validBody()));
    expect(response.status).toBe(401);
    expect(await read(response)).toEqual({ success: false, code: 'unauthorized', error: 'Unauthorized' });
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });
});

describe('happy path', () => {
  it('R-3 201 with the reference; createWithSupportEmail gets exactly the session id and the server context; no-store', async () => {
    const response = await POST(post(validBody()));
    expect(response.status).toBe(201);
    expect(await read(response)).toEqual({ success: true, data: { reference: REFERENCE } });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mockStore).toHaveBeenCalledTimes(1);
    expect(mockStore.mock.calls[0][0]).toEqual({
      userId: USER.id,
      message: MESSAGE_SENTINEL,
      categoryHint: 'bug',
      page: PAGE_SENTINEL,
      area: 'crm',
      environment: 'unknown',
    });
  });

  it('R-3 the session id is passed on exactly as getUser returned it (QA EC-3), to both windows in order', async () => {
    await POST(post(validBody()));
    expect(mockRateLimitAccount.mock.calls).toEqual([
      [ISSUE_REPORT_RATE_LIMIT_ROUTE, USER.id, ISSUE_REPORT_RATE_LIMITS.hourly],
      [ISSUE_REPORT_RATE_LIMIT_ROUTE, USER.id, ISSUE_REPORT_RATE_LIMITS.daily],
    ]);
    expect(mockRateLimitAccount.mock.calls[0][1]).toBe(USER.id);
  });

  it('R-4 no categoryHint: createWithSupportEmail gets categoryHint null; 201', async () => {
    const response = await POST(post({ message: MESSAGE_SENTINEL, page: PAGE_SENTINEL }));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0].categoryHint).toBeNull();
  });

  it('R-9 a padded 10-character message is stored trimmed', async () => {
    const response = await POST(post(validBody({ message: '  0123456789  ' })));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0].message).toBe('0123456789');
  });

  it('R-13 5,000 astral characters (10,000 UTF-16 units) are accepted: code points are counted', async () => {
    const message = String.fromCodePoint(0x1f600).repeat(5000);
    expect(message.length).toBe(10000);
    const response = await POST(post(validBody({ message })));
    expect(response.status).toBe(201);
  });
});

describe('the body cannot name a user or a recipient (CR-1, CR-2, CO-1)', () => {
  it.each([
    ['userId', { userId: OTHER }],
    ['user_id', { user_id: OTHER }],
  ])('R-5 a body %s is refused with 400; the limiter and the repository are never called', async (_name, extra) => {
    const response = await POST(post(validBody(extra)));
    expect(response.status).toBe(400);
    const body = await read(response);
    expect(body.code).toBe('invalid_input');
    expect(body.details).toBeUndefined();
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it.each(['area', 'environment', 'email', 'to', 'recipient', 'reference', 'status'])(
    'R-6 a body %s is refused with 400; the repository is never called',
    async (key) => {
      const response = await POST(post(validBody({ [key]: 'x' })));
      expect(response.status).toBe(400);
      expect(mockStore).not.toHaveBeenCalled();
    }
  );
});

describe('invalid input', () => {
  it.each([
    ['R-7 whitespace only (CO-4)', { message: '          ' }],
    ['R-8 five code points after trim', { message: '   short   ' }],
    ['R-10 NUL in the message (CO-2)', { message: `The invoice${NUL} total is wrong` }],
    ['R-11 NUL in the page (CO-2)', { page: `/business-os/crm${NUL}` }],
    ['R-12 5,001 code points', { message: 'a'.repeat(5001) }],
    ['R-14 page without a leading slash', { page: 'business-os/crm' }],
    ['R-14 page with a query', { page: '/business-os/crm?id=1' }],
    ['R-14 page with a fragment', { page: '/business-os/crm#x' }],
    ['R-14 page of 513 code points', { page: `/${'a'.repeat(512)}` }],
    ['R-14 page with a tab (RC-1)', { page: `/business-os/${String.fromCharCode(9)}crm` }],
    ['R-14 page with a line break (RC-1)', { page: `/business-os/crm${String.fromCharCode(10)}` }],
    ['R-14 page with DEL (RC-1)', { page: `/business-os/${String.fromCharCode(127)}` }],
    ['R-15 an unknown category hint', { categoryHint: 'other' }],
  ])('%s: 400, never 500, nothing counted or stored', async (_name, overrides) => {
    const response = await POST(post(validBody(overrides)));
    expect(response.status).toBe(400);
    expect((await read(response)).code).toBe('invalid_input');
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid JSON', '{"message": '],
    ['a JSON array', '[]'],
    ['a blank body', ''],
    ['a JSON string', '"hello there friend"'],
  ])('R-16 %s: 400', async (_name, raw) => {
    const response = await POST(postRaw(raw));
    expect(response.status).toBe(400);
    expect((await read(response)).code).toBe('invalid_input');
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('R-16 in development the 400 carries the Zod details; outside it never does', async () => {
    env.NODE_ENV = 'development';
    const dev = await read(await POST(post(validBody({ message: 'short' }))));
    expect(dev.details).toBeDefined();
    env.NODE_ENV = 'production';
    const prod = await read(await POST(post(validBody({ message: 'short' }))));
    expect(prod.details).toBeUndefined();
  });

  it('R-17 a body over 64 KiB: 413 payload_too_large, never parsed, the limiter never called', async () => {
    const raw = JSON.stringify(validBody({ message: 'a'.repeat(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES) }));
    expect(Buffer.byteLength(raw, 'utf8')).toBeGreaterThan(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES);
    const parseSpy = jest.spyOn(JSON, 'parse');
    let response: Response;
    try {
      response = await POST(postRaw(raw));
      // The route never parsed the oversize text.
      expect(parseSpy).not.toHaveBeenCalled();
    } finally {
      parseSpy.mockRestore();
    }
    expect(response.status).toBe(413);
    expect(await read(response)).toEqual({ success: false, code: 'payload_too_large', error: 'Request body too large' });
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('R-17 the cap counts UTF-8 bytes, not characters: 22,000 three-byte characters are over it', async () => {
    const raw = JSON.stringify(validBody({ message: String.fromCharCode(0x4e00).repeat(22000) }));
    expect(Buffer.byteLength(raw, 'utf8')).toBeGreaterThan(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES);
    expect(raw.length).toBeLessThan(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES);
    const response = await POST(postRaw(raw));
    expect(response.status).toBe(413);
  });

  it('R-17 a declared Content-Length over the cap is refused before the body is read (fast path)', async () => {
    const request = post(validBody(), { 'content-length': String(ISSUE_REPORT_SUBMIT_MAX_BODY_BYTES + 1) });
    const textSpy = jest.spyOn(request, 'text');
    const response = await POST(request);
    expect(response.status).toBe(413);
    expect(textSpy).not.toHaveBeenCalled();
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
  });

  it('R-23 an invalid or oversize body never spends an allowance (CR-4: counted after Zod)', async () => {
    await POST(post(validBody({ message: '          ' })));
    await POST(postRaw(JSON.stringify(validBody({ message: 'a'.repeat(70000) }))));
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
  });
});

describe('rate limit (CR-4, SR-8)', () => {
  it('R-18 over the hourly limit: 429 with the route body and Retry-After; the daily window and the store never run', async () => {
    mockRateLimitAccount.mockResolvedValueOnce(refused(1834));
    const response = await POST(post(validBody()));
    expect(response.status).toBe(429);
    expect(await read(response)).toEqual({
      success: false,
      code: 'issue_report_rate_limited',
      // User side, SA RC-3: the additive field naming the window.
      window: 'hourly',
      error: 'Too many reports in a short time. Please try again later.',
      retryAfterSeconds: 1834,
    });
    expect(response.headers.get('retry-after')).toBe('1834');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mockRateLimitAccount).toHaveBeenCalledTimes(1);
    expect(mockRateLimitAccount.mock.calls[0][2]).toEqual(ISSUE_REPORT_RATE_LIMITS.hourly);
    expect(mockStore).not.toHaveBeenCalled();
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('R-19 hourly allowed, over the daily limit: 429 with the daily wait; nothing stored', async () => {
    mockRateLimitAccount.mockResolvedValueOnce(allowed(1200)).mockResolvedValueOnce(refused(40000, 21));
    const response = await POST(post(validBody()));
    expect(response.status).toBe(429);
    const body = await read(response);
    expect(body.code).toBe('issue_report_rate_limited');
    // User side, SA RC-3: same code, the daily window named.
    expect(body.window).toBe('daily');
    expect(body.retryAfterSeconds).toBe(40000);
    expect(response.headers.get('retry-after')).toBe('40000');
    expect(mockRateLimitAccount).toHaveBeenCalledTimes(2);
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('R-19 the refusal is logged with the window, hits and limit', async () => {
    mockRateLimitAccount.mockResolvedValueOnce(allowed()).mockResolvedValueOnce(refused(40000, 21));
    await POST(post(validBody()));
    const line = loggerMock.__calls.find((c) => (c.args[0] as Record<string, unknown>).code === 'issue_report_rate_limited');
    expect(line?.level).toBe('info');
    expect(line?.args[0]).toEqual({ userId: USER.id, code: 'issue_report_rate_limited', window: 'daily', hits: 21, limit: 20 });
  });

  it('R-26 a degraded counter fails open: 201, stored, one warn with rate_limit_degraded', async () => {
    mockRateLimitAccount
      .mockResolvedValueOnce({ allowed: true, hits: 0, degraded: true, retryAfterSeconds: 100 })
      .mockResolvedValueOnce(allowed());
    const response = await POST(post(validBody()));
    expect(response.status).toBe(201);
    expect(mockStore).toHaveBeenCalledTimes(1);
    const warns = loggerMock.__calls.filter((c) => c.level === 'warn');
    expect(warns).toHaveLength(1);
    expect(warns[0].args[0]).toEqual({ userId: USER.id, window: 'hourly', code: 'rate_limit_degraded' });
  });

  it('D-1 a limiter throw is the generic 500 with no details outside development; nothing stored', async () => {
    mockRateLimitAccount.mockRejectedValueOnce(new Error(`limiter exploded ${DB_SENTINEL}`));
    const response = await POST(post(validBody()));
    expect(response.status).toBe(500);
    const body = await read(response);
    expect(body).toEqual({ success: false, code: 'internal_error', error: 'Internal server error' });
    expect(JSON.stringify(body)).not.toContain(DB_SENTINEL);
    expect(mockStore).not.toHaveBeenCalled();
  });
});

describe('failures never leak detail (CO-3)', () => {
  it('R-20 the repository returns an error: 500 issue_report_not_stored, no details, no sentinel; only its code is logged', async () => {
    const error = Object.assign(new Error(DB_SENTINEL), { code: 'XX000' });
    mockStore.mockResolvedValueOnce({ data: null, error });
    const response = await POST(post(validBody()));
    expect(response.status).toBe(500);
    const body = await read(response);
    expect(body).toEqual({ success: false, code: 'issue_report_not_stored', error: 'Could not send your report. Please try again.' });
    expect(JSON.stringify(body)).not.toContain(DB_SENTINEL);
    const line = loggerMock.__calls.find((c) => c.level === 'error');
    expect(line?.args[0]).toEqual({ userId: USER.id, code: 'issue_report_not_stored', errorCode: 'XX000' });
    expect(JSON.stringify(loggerMock.__calls)).not.toContain(DB_SENTINEL);
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('R-20 in development the store failure carries its message as details', async () => {
    env.NODE_ENV = 'development';
    mockStore.mockResolvedValueOnce({ data: null, error: new Error(DB_SENTINEL) });
    const body = await read(await POST(post(validBody())));
    expect(body.details).toBe(DB_SENTINEL);
  });

  it('R-21 getUser throws: 500 internal_error with no details outside development, details in development', async () => {
    mockGetUser.mockRejectedValueOnce(new Error(DB_SENTINEL));
    const outside = await POST(post(validBody()));
    expect(outside.status).toBe(500);
    const outsideBody = await read(outside);
    expect(outsideBody).toEqual({ success: false, code: 'internal_error', error: 'Internal server error' });
    expect(JSON.stringify(outsideBody)).not.toContain(DB_SENTINEL);

    env.NODE_ENV = 'development';
    mockGetUser.mockRejectedValueOnce(new Error(DB_SENTINEL));
    const dev = await read(await POST(post(validBody())));
    expect(dev.details).toBe(DB_SENTINEL);
  });
});

describe('logs, audit, area, environment, correlation id', () => {
  it('R-22 no log line ever holds the message or the page (CR-7)', async () => {
    await POST(post(validBody()));
    mockRateLimitAccount.mockResolvedValueOnce(refused(10));
    await POST(post(validBody()));
    mockStore.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('x'), { code: 'XX000' }) });
    await POST(post(validBody()));
    await POST(post(validBody({ message: 'short' })));
    expect(loggerMock.__calls.length).toBeGreaterThan(0);
    const all = JSON.stringify(loggerMock.__calls);
    expect(all).not.toContain(MESSAGE_SENTINEL);
    expect(all).not.toContain('SENTINEL-PAGE');
    expect(all).not.toContain(USER.email);
    // Every line comes from the correlation-id child, never the root logger.
    for (const level of ['info', 'warn', 'error', 'debug']) expect(loggerMock.__root[level]).not.toHaveBeenCalled();
  });

  it('R-22 the stored line carries ids, area, environment and the hint only', async () => {
    await POST(post(validBody()));
    const line = loggerMock.__calls.find((c) => c.args[1] === 'Issue report submitted');
    expect(line?.level).toBe('info');
    const fields = line?.args[0] as Record<string, unknown>;
    // User side: + hasContext, a boolean that carries no user content.
    expect(Object.keys(fields).sort()).toEqual(['area', 'categoryHint', 'durationMs', 'environment', 'hasContext', 'reference', 'reportId', 'userId']);
    expect(typeof fields.hasContext).toBe('boolean');
    expect(fields).toMatchObject({ userId: USER.id, reportId: REPORT_ID, reference: REFERENCE, area: 'crm', categoryHint: 'bug' });
  });

  it('R-24 one BOS_ISSUE_REPORT_SUBMITTED through logAndFlush, with exactly the safe details', async () => {
    await POST(post(validBody()));
    expect(mockLogAndFlush).toHaveBeenCalledTimes(1);
    const [entry, flushLogger, context] = mockLogAndFlush.mock.calls[0];
    expect(entry).toEqual({
      action: AUDIT_EVENTS.BOS_ISSUE_REPORT_SUBMITTED,
      entityType: 'issue_report',
      entityId: REPORT_ID,
      userId: USER.id,
      resourceName: REFERENCE,
      details: { reference: REFERENCE, category_hint: 'bug', area: 'crm', environment: 'unknown' },
      severity: 'info',
    });
    expect(entry.action).toBe('BOS_ISSUE_REPORT_SUBMITTED');
    expect(JSON.stringify(entry)).not.toContain(MESSAGE_SENTINEL);
    expect(JSON.stringify(entry)).not.toContain('SENTINEL-PAGE');
    expect(flushLogger).toBeDefined();
    expect(context).toEqual({ reason: 'issue report submitted', continues: 'the report stands' });
  });

  it('R-24 no audit on any refusal', async () => {
    mockFlag.mockReturnValueOnce(false);
    await POST(post(validBody()));
    mockGetUser.mockResolvedValueOnce(null);
    await POST(post(validBody()));
    await POST(post(validBody({ userId: OTHER })));
    mockRateLimitAccount.mockResolvedValueOnce(refused(10));
    await POST(post(validBody()));
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('R-24 the route awaits the bounded flush before it answers (SA Q11)', async () => {
    let resolved = false;
    mockLogAndFlush.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            resolved = true;
            resolve();
          }, 5)
        )
    );
    const response = await POST(post(validBody()));
    expect(response.status).toBe(201);
    expect(resolved).toBe(true);
  });

  it('R-25 area and environment wiring: crm, no area for settings, staging for a main preview build', async () => {
    env.VERCEL_ENV = 'preview';
    env.VERCEL_GIT_COMMIT_REF = 'main';
    await POST(post(validBody({ page: '/business-os/crm/contacts/:id' })));
    expect(mockStore.mock.calls[0][0]).toMatchObject({ area: 'crm', environment: 'staging' });

    await POST(post(validBody({ page: '/business-os/settings' })));
    expect(mockStore.mock.calls[1][0]).toMatchObject({ area: null, environment: 'staging' });

    env.VERCEL_GIT_COMMIT_REF = 'feature/x';
    await POST(post(validBody({ page: '/business-os/money' })));
    expect(mockStore.mock.calls[2][0]).toMatchObject({ area: 'payments', environment: 'preview' });
  });

  it('R-27 an incoming x-correlation-id is the one bound to the child logger', async () => {
    await POST(post(validBody(), { 'x-correlation-id': 'corr-123' }));
    expect(loggerMock.__childArgs).toEqual([{ correlationId: 'corr-123' }]);
  });

  it('R-27 without one, a fresh uuid is bound', async () => {
    await POST(post(validBody()));
    const bound = loggerMock.__childArgs[0] as { correlationId: string };
    expect(bound.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('slice 1.3b: the store-first write (§10.1, §10.2, CO-3)', () => {
  const ROUTE_SOURCE = readFileSync(join(__dirname, '..', 'route.ts'), 'utf8');

  it('R-3 the route calls createWithSupportEmail and references create nowhere (SA Q4)', () => {
    expect(ROUTE_SOURCE).toContain('issueReportRepository.createWithSupportEmail(');
    expect(ROUTE_SOURCE).not.toMatch(/issueReportRepository[.]create[(]/);
    expect(ROUTE_SOURCE).not.toContain('.create(');
  });

  it('R-3 one store call per accepted report, with exactly the six allow-listed keys', async () => {
    await POST(post(validBody()));
    expect(mockStore).toHaveBeenCalledTimes(1);
    expect(Object.keys(mockStore.mock.calls[0][0]).sort()).toEqual(['area', 'categoryHint', 'environment', 'message', 'page', 'userId']);
  });

  it('R-24 the audit entityId and reference are the ones the new method returned', async () => {
    mockStore.mockImplementationOnce(async (input: Record<string, unknown>) => ({
      data: { ...storedRow(input), id: OTHER, reference: 'R-ABCDEFGH' },
      error: null,
    }));
    const response = await POST(post(validBody()));
    expect(await read(response)).toEqual({ success: true, data: { reference: 'R-ABCDEFGH' } });
    const [entry] = mockLogAndFlush.mock.calls[0];
    expect(entry).toMatchObject({ entityId: OTHER, resourceName: 'R-ABCDEFGH', details: { reference: 'R-ABCDEFGH' } });
  });

  it('R-20 the new method answering no row and no error is still the 500, with no audit', async () => {
    mockStore.mockResolvedValueOnce({ data: null, error: null });
    const response = await POST(post(validBody()));
    expect(response.status).toBe(500);
    expect((await read(response)).code).toBe('issue_report_not_stored');
    expect(mockLogAndFlush).not.toHaveBeenCalled();
  });

  it('nothing is stored over the limit: R-18 / R-19 / R-23 never reach createWithSupportEmail', async () => {
    mockRateLimitAccount.mockResolvedValueOnce(refused(10));
    await POST(post(validBody()));
    mockRateLimitAccount.mockResolvedValueOnce(allowed()).mockResolvedValueOnce(refused(10, 21));
    await POST(post(validBody()));
    await POST(post(validBody({ message: '          ' })));
    expect(mockStore).not.toHaveBeenCalled();
  });
});

describe('slice 1.3b: invisible code points in page are refused (SA 1.3 RC-10, §18.6)', () => {
  /** Every code point the table names, the ends of each range and one inside it. */
  const SAMPLES: number[] = [];
  for (const [first, last] of ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES) {
    for (const codePoint of new Set([first, Math.floor((first + last) / 2), last])) SAMPLES.push(codePoint);
  }

  it('the table is the one the §14.4 list names', () => {
    expect(ISSUE_REPORT_INVISIBLE_CODE_POINT_RANGES.map(([first, last]) => [first.toString(16), last.toString(16)])).toEqual([
      ['80', '9f'],
      ['61c', '61c'],
      ['200b', '200d'],
      ['200e', '200f'],
      ['2028', '2029'],
      ['202a', '202e'],
      ['2060', '2060'],
      ['2066', '2069'],
      ['feff', 'feff'],
    ]);
  });

  it.each(SAMPLES.map((codePoint) => [codePoint.toString(16).toUpperCase().padStart(4, '0'), codePoint]))(
    'U+%s in page: 400 invalid_input, nothing counted or stored',
    async (_hex, codePoint) => {
      const page = `/business-os/crm${String.fromCodePoint(codePoint as number)}contacts`;
      const response = await POST(post(validBody({ page })));
      expect(response.status).toBe(400);
      expect((await read(response)).code).toBe('invalid_input');
      expect(mockRateLimitAccount).not.toHaveBeenCalled();
      expect(mockStore).not.toHaveBeenCalled();
    }
  );

  it('the code points either side of each range are still accepted in page', async () => {
    const neighbours = [0x7e, 0xa0, 0x61b, 0x61d, 0x200a, 0x2027, 0x202f, 0x205f, 0x2061, 0x2065, 0x206a, 0xfefe, 0xff00];
    for (const codePoint of neighbours) {
      const response = await POST(post(validBody({ page: `/business-os/crm/${String.fromCodePoint(codePoint)}` })));
      expect([codePoint.toString(16), response.status]).toEqual([codePoint.toString(16), 201]);
    }
  });

  it('a Hebrew message holding a right-to-left mark (U+200F) is still accepted and stored as written', async () => {
    const RLM = String.fromCodePoint(0x200f);
    const message = `${String.fromCodePoint(0x05d4, 0x05d7, 0x05e9, 0x05d1, 0x05d5, 0x05df)} ${RLM}INV-42${RLM} ${String.fromCodePoint(0x05dc, 0x05d0)} ${String.fromCodePoint(0x05e0, 0x05e9, 0x05de, 0x05e8)}`;
    const response = await POST(post(validBody({ message })));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0].message).toBe(message);
    expect(mockStore.mock.calls[0][0].message).toContain(RLM);
  });

  it('the route predicate and the email encoder read the same range table (source test)', () => {
    const root = join(__dirname, '..', '..', '..', '..', '..');
    const submit = readFileSync(join(root, 'lib', 'business-os', 'issue-reports', 'issueReportSubmit.ts'), 'utf8');
    const template = readFileSync(join(root, 'lib', 'email', 'templates', 'issue-report-support.ts'), 'utf8');
    const TABLE_MODULE = "from '@/lib/business-os/issue-reports/issueReportInvisibleCodePoints'";
    expect(submit).toContain(TABLE_MODULE);
    expect(submit).toContain('!hasIssueReportInvisibleCodePoint(value)');
    expect(template).toContain(TABLE_MODULE);
    expect(template).toContain('markIssueReportInvisibleCodePoints(');
    // Neither keeps a private copy of a range.
    for (const source of [submit, template]) {
      expect(source).not.toMatch(/0x202[aAeE]|0x206[69]|0x[fF][eE][fF][fF]/);
    }
  });
});

describe('user side: the pilot list (SA Q-S3)', () => {
  it('an account off the M1 list: 404 not_found after the session; nothing counted or stored', async () => {
    mockOpenFor.mockReturnValue(false);
    const response = await POST(post(validBody()));
    expect(response.status).toBe(404);
    expect((await read(response)).code).toBe('not_found');
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockOpenFor).toHaveBeenCalledWith(USER.id);
    expect(mockRateLimitAccount).not.toHaveBeenCalled();
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('order: switch off is 404 before the session; no session is 401 before the list', async () => {
    mockFlag.mockReturnValue(false);
    await POST(post(validBody()));
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockOpenFor).not.toHaveBeenCalled();
    mockFlag.mockReturnValue(true);
    mockGetUser.mockResolvedValue(null);
    const response = await POST(post(validBody()));
    expect(response.status).toBe(401);
    expect(mockOpenFor).not.toHaveBeenCalled();
  });
});

describe('user side: the 429 names its window (SA RC-3)', () => {
  it('the window is the only new field; retryAfterSeconds is unchanged', async () => {
    mockRateLimitAccount.mockResolvedValueOnce(refused(10));
    const body = await read(await POST(post(validBody())));
    expect(Object.keys(body).sort()).toEqual(['code', 'error', 'retryAfterSeconds', 'success', 'window']);
  });
});

describe('user side: the M2 context (D-7, D-8, SA RC-8)', () => {
  const browserContext = {
    device: { browser: 'Chrome', browserVersion: '131', os: 'macOS', deviceClass: 'desktop', viewport: { width: 1440, height: 900 } },
    ui: { language: 'en', direction: 'ltr' },
    errors: [],
    failedRequests: [],
  };

  it('a context is built on the server and stored with the report', async () => {
    const response = await POST(post(validBody({ context: browserContext })));
    expect(response.status).toBe(201);
    expect(mockContextOpenFor).toHaveBeenCalledWith(USER.id);
    expect(mockBuildContext).toHaveBeenCalledTimes(1);
    expect(mockBuildContext.mock.calls[0][0]).toMatchObject({ userId: USER.id, browser: browserContext });
    expect(mockStore.mock.calls[0][0]).toMatchObject({ userId: USER.id, context: { ...browserContext, appVersion: 'abc1234' } });
  });

  it('unknown keys inside the context are stripped before the builder sees them; a client appVersion, timezone or plan is dropped', async () => {
    await POST(post(validBody({ context: { ...browserContext, appVersion: 'forged', timezone: 'Forged/Zone', plan: 'Forged', secret: 'x' } })));
    const seen = mockBuildContext.mock.calls[0][0].browser as Record<string, unknown>;
    for (const key of ['appVersion', 'timezone', 'plan', 'secret']) expect(seen).not.toHaveProperty(key);
  });

  it('an unknown key at the top of the body is still a 400 (the body stays strict)', async () => {
    const response = await POST(post(validBody({ contextExtra: {} })));
    expect(response.status).toBe(400);
  });

  it('a context with eleven errors is a 400: the buffers are capped at ten', async () => {
    const error = { type: 'TypeError', message: 'x', at: '2026-12-11T10:00:00.000Z' };
    const response = await POST(post(validBody({ context: { errors: Array.from({ length: 11 }, () => error) } })));
    expect(response.status).toBe(400);
    expect(mockStore).not.toHaveBeenCalled();
  });

  it('M2 not open for the account: the context is ignored, the report is stored without it', async () => {
    mockContextOpenFor.mockReturnValue(false);
    const response = await POST(post(validBody({ context: browserContext })));
    expect(response.status).toBe(201);
    expect(mockBuildContext).not.toHaveBeenCalled();
    expect(mockStore.mock.calls[0][0]).not.toHaveProperty('context');
  });

  it('the builder drops the context (null): the report is stored without it', async () => {
    mockBuildContext.mockResolvedValue(null);
    const response = await POST(post(validBody({ context: browserContext })));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0]).not.toHaveProperty('context');
  });

  it('the builder throws: the report still stands (201, stored without context, one warn)', async () => {
    mockBuildContext.mockRejectedValue(new Error('boom'));
    const response = await POST(post(validBody({ context: browserContext })));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0]).not.toHaveProperty('context');
    expect(loggerMock.__calls.some((c) => c.level === 'warn' && (c.args[0] as Record<string, unknown>).code === 'issue_report_context_failed')).toBe(true);
  });

  it('no context in the body: the builder is never called and the store call has the six keys of before', async () => {
    await POST(post(validBody()));
    expect(mockBuildContext).not.toHaveBeenCalled();
    expect(Object.keys(mockStore.mock.calls[0][0]).sort()).toEqual(['area', 'categoryHint', 'environment', 'message', 'page', 'userId']);
  });

  it('a context value never appears in a log line', async () => {
    const sentinel = 'SENTINEL-CONTEXT-VALUE';
    await POST(post(validBody({ context: { ...browserContext, errors: [{ type: 'TypeError', message: sentinel, at: '2026-12-11T10:00:00.000Z' }] } })));
    expect(JSON.stringify(loggerMock.__calls)).not.toContain(sentinel);
  });
});

describe('user side: the server pass on the page (D-5, task A.8; SA code review 3)', () => {
  it('a raw record id in the page is stored as :id, and the area still comes from the path', async () => {
    const response = await POST(post(validBody({ page: '/business-os/crm/contacts/3f9c1111-2222-4333-8444-55555555a12e' })));
    expect(response.status).toBe(201);
    expect(mockStore.mock.calls[0][0]).toMatchObject({ page: '/business-os/crm/contacts/:id', area: 'crm' });
  });

  it('an all-digit segment is replaced too; a word segment is kept', async () => {
    await POST(post(validBody({ page: '/business-os/money/12345' })));
    expect(mockStore.mock.calls[0][0]).toMatchObject({ page: '/business-os/money/:id' });
  });
});
