/**
 * The recent errors and failed requests recorder (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-11, task C.4; SA RC-3;
 * requirement 2.2, SR-18). A fake window: no browser, no network.
 *
 * The load-bearing facts: the caller gets the SAME promise and the SAME
 * Response; nothing is awaited on the caller's path; a failed request creates
 * ZERO unhandled rejections of the recorder's own; AbortError is ignored;
 * another origin never records a path; a Request body is never read.
 */

import {
  installIssueReportRecorder,
  isIssueReportRecorderInstalled,
  readIssueReportRecorder,
  resetIssueReportRecorderForTests,
  type IssueReportRecorderWindow,
} from '../issueReportRecorder';
import { ISSUE_REPORT_BUFFER_MAX } from '../issueReportContext';

const ORIGIN = 'https://app.example.com';
const NOW = Date.parse('2026-12-11T10:00:00.000Z');

type Listener = (event: unknown) => void;

function fakeWindow(fetchImpl: (input: unknown, init?: unknown) => Promise<Response>) {
  const listeners: Record<string, Listener[]> = { error: [], unhandledrejection: [] };
  const win: IssueReportRecorderWindow = {
    fetch: fetchImpl as unknown as typeof fetch,
    location: { origin: ORIGIN, href: `${ORIGIN}/business-os/money` },
    addEventListener: (type, listener) => listeners[type].push(listener),
  };
  return { win, listeners };
}

function response(status: number, headers: Record<string, string> = {}): Response {
  const get = jest.fn((name: string) => headers[name.toLowerCase()] ?? null);
  return { status, headers: { get } } as unknown as Response;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

beforeEach(() => {
  resetIssueReportRecorderForTests(() => NOW);
  unhandled = [];
  process.on('unhandledRejection', onUnhandled);
});
afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
});

describe('installation', () => {
  it('installs once; a second call changes nothing', () => {
    const { win, listeners } = fakeWindow(async () => response(200));
    expect(installIssueReportRecorder(win)).toBe(true);
    const wrapped = win.fetch;
    expect(installIssueReportRecorder(win)).toBe(false);
    expect(win.fetch).toBe(wrapped);
    expect(listeners.error).toHaveLength(1);
    expect(isIssueReportRecorderInstalled()).toBe(true);
  });
});

describe('the fetch observer (SR-18, SA RC-3)', () => {
  it('returns the SAME promise and the SAME Response object', async () => {
    const res = response(200);
    const original = Promise.resolve(res);
    const { win } = fakeWindow(() => original);
    installIssueReportRecorder(win);
    const returned = win.fetch('/api/x');
    expect(returned).toBe(original);
    expect(await returned).toBe(res);
  });

  it('a successful response records nothing and reads no header', async () => {
    const res = response(200, { 'x-correlation-id': 'c1' });
    const { win } = fakeWindow(async () => res);
    installIssueReportRecorder(win);
    await win.fetch('/api/x');
    await flush();
    expect(readIssueReportRecorder().failedRequests).toEqual([]);
    expect((res.headers.get as jest.Mock)).not.toHaveBeenCalled();
  });

  it('a 500 on our origin records method, path pattern (ids replaced, no query), status and the correlation id only', async () => {
    const res = response(500, { 'x-correlation-id': 'corr-1' });
    const { win } = fakeWindow(async () => res);
    installIssueReportRecorder(win);
    await win.fetch('/api/payments/12345/mark-paid?token=secret', { method: 'post', body: 'SECRET-BODY' });
    await flush();
    expect(readIssueReportRecorder().failedRequests).toEqual([
      { method: 'POST', path: '/api/payments/:id/mark-paid', otherOrigin: false, status: 500, correlationId: 'corr-1', at: new Date(NOW).toISOString() },
    ]);
    expect((res.headers.get as jest.Mock).mock.calls).toEqual([['x-correlation-id']]);
    expect(JSON.stringify(readIssueReportRecorder())).not.toContain('SECRET');
  });

  it('RC-3 b: another origin records method, status and "other origin", never its path or correlation id', async () => {
    const { win } = fakeWindow(async () => response(403, { 'x-correlation-id': 'theirs' }));
    installIssueReportRecorder(win);
    await win.fetch('https://api.stripe.com/v1/customers/cus_secret123');
    await flush();
    expect(readIssueReportRecorder().failedRequests[0]).toMatchObject({ method: 'GET', path: null, otherOrigin: true, status: 403, correlationId: null });
  });

  it('RC-3 c: a Request input gives its url and method only; its body is never read', async () => {
    const bodyRead = jest.fn();
    const request = {
      url: `${ORIGIN}/api/crm/contacts/3f9c1111-2222-4333-8444-55555555a12e`,
      method: 'PATCH',
      get body() {
        bodyRead();
        return 'SECRET';
      },
      text: bodyRead,
      json: bodyRead,
    };
    const { win } = fakeWindow(async () => response(422));
    installIssueReportRecorder(win);
    await win.fetch(request as unknown as Request);
    await flush();
    expect(bodyRead).not.toHaveBeenCalled();
    expect(readIssueReportRecorder().failedRequests[0]).toMatchObject({ method: 'PATCH', path: '/api/crm/contacts/:id', status: 422 });
  });

  it('RC-3: a network error is recorded once, the caller sees the ORIGINAL rejection, and there are ZERO unhandled rejections', async () => {
    const failure = new TypeError('Failed to fetch');
    const { win } = fakeWindow(() => Promise.reject(failure));
    installIssueReportRecorder(win);
    await expect(win.fetch('/api/x')).rejects.toBe(failure);
    await flush();
    await flush();
    expect(unhandled).toEqual([]);
    expect(readIssueReportRecorder().failedRequests).toEqual([
      expect.objectContaining({ method: 'GET', path: '/api/x', status: null, correlationId: null }),
    ]);
  });

  it('RC-3 a: an AbortError is not recorded (and still reaches the caller)', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const { win } = fakeWindow(() => Promise.reject(abort));
    installIssueReportRecorder(win);
    await expect(win.fetch('/_next/data')).rejects.toBe(abort);
    await flush();
    expect(readIssueReportRecorder().failedRequests).toEqual([]);
    expect(unhandled).toEqual([]);
  });

  // SA code review 11: rewritten so it can fail. The recorder's branch is attached to the ORIGINAL
  // promise before it is returned, so it runs first; what matters is that the caller never waits on
  // it and never sees it fail. A wrapper that awaited would return a new promise (identity fails), and
  // one whose branch could reject would break the caller (the throwing-header case fails).
  it('nothing is awaited on the caller path: a pending fetch is returned at once, as the same promise', () => {
    const pending = new Promise<Response>(() => undefined);
    const { win } = fakeWindow(() => pending);
    installIssueReportRecorder(win);
    const returned = win.fetch('/api/x');
    expect(returned).toBe(pending);
    expect(readIssueReportRecorder().failedRequests).toEqual([]);
  });

  it('the recorder branch failing (a header read that throws) never reaches the caller', async () => {
    const res = { status: 500, headers: { get: () => { throw new Error('headers exploded'); } } } as unknown as Response;
    const { win } = fakeWindow(async () => res);
    installIssueReportRecorder(win);
    await expect(win.fetch('/api/x')).resolves.toBe(res);
    await flush();
    expect(unhandled).toEqual([]);
  });

  it(`keeps at most ${ISSUE_REPORT_BUFFER_MAX} entries, the newest`, async () => {
    const { win } = fakeWindow(async () => response(500));
    installIssueReportRecorder(win);
    for (let i = 0; i < ISSUE_REPORT_BUFFER_MAX + 5; i += 1) await win.fetch(`/api/item-${i}`);
    await flush();
    const paths = readIssueReportRecorder().failedRequests.map((entry) => entry.path);
    expect(paths).toHaveLength(ISSUE_REPORT_BUFFER_MAX);
    expect(paths[paths.length - 1]).toBe(`/api/item-${ISSUE_REPORT_BUFFER_MAX + 4}`);
  });

  it('entries older than 15 minutes are not read', async () => {
    let now = NOW;
    resetIssueReportRecorderForTests(() => now);
    const { win } = fakeWindow(async () => response(500));
    installIssueReportRecorder(win);
    await win.fetch('/api/old');
    await flush();
    now = NOW + 16 * 60 * 1000;
    expect(readIssueReportRecorder().failedRequests).toEqual([]);
  });
});

describe('error listeners', () => {
  it('an error event records type, redacted message and our own frames only', () => {
    const { win, listeners } = fakeWindow(async () => response(200));
    installIssueReportRecorder(win);
    const stack = [
      'TypeError: x',
      `    at render (${ORIGIN}/_next/static/chunks/app/page-123.js?v=9:10:5)`,
      '    at other (https://cdn.example.net/lib.js:1:1)',
    ].join(String.fromCharCode(10));
    listeners.error[0]({ message: 'ignored', error: { name: 'TypeError', message: 'no total for maya@example.com', stack } });
    const [entry] = readIssueReportRecorder().errors;
    expect(entry.type).toBe('TypeError');
    expect(entry.message).toBe('no total for [email]');
    expect(entry.frames).toEqual(['/_next/static/chunks/app/page-123.js']);
  });

  it('an unhandled rejection with a string reason, and an AbortError reason is ignored', () => {
    const { win, listeners } = fakeWindow(async () => response(200));
    installIssueReportRecorder(win);
    listeners.unhandledrejection[0]({ reason: 'card 4242424242424242' });
    listeners.unhandledrejection[0]({ reason: Object.assign(new Error('x'), { name: 'AbortError' }) });
    const errors = readIssueReportRecorder().errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ type: 'UnhandledRejection', message: 'card [number]' });
  });
});
