/**
 * maintenance-probe (MM-2) end to end with an injected fetch. No test reaches
 * the network: every request goes to the fake below. Never imports run.ts.
 */

import {
  DEFAULT_CUSTOMER_PATH,
  OWNER_PAGE_PATH,
  PROBE_API_PATH,
  PROBE_SESSION_COOKIE,
  PROBE_USER_AGENT,
  SIGN_IN_PATH,
  WAIT_STEP_MS,
  formatReport,
  isAcceptableCustomerPath,
  parseArgs,
  runCli,
  type FetchLike,
  type ProbeDeps,
} from '../probe';

const BASE = 'https://probe-target.example.com';
const BOOKING = '/c/secret-code/book';
const SITE = '/site/joes-barber';

// The live 503s, as the gate sends them (R-4).
const PAGE_503 = {
  status: 503,
  headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '1800', 'cache-control': 'no-store' },
  body: '<!doctype html><html lang="en"><head><meta name="robots" content="noindex"></head><body>We will be back</body></html>',
};
const API_503 = {
  status: 503,
  headers: { 'content-type': 'application/json', 'retry-after': '1800', 'cache-control': 'no-store' },
  body: JSON.stringify({ success: false, error: 'AgentsPilot is down for scheduled maintenance. Please try again shortly.' }),
};

interface Reply {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}
type Handler = (path: string, hasSession: boolean) => Reply | 'network';

interface Call {
  path: string;
  init: RequestInit;
}

function fakeFetch(handler: Handler): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname;
    calls.push({ path, init });
    const cookie = (init.headers as Record<string, string>).Cookie;
    const reply = handler(path, cookie !== undefined);
    if (reply === 'network') throw new TypeError(`fetch failed for ${input}`);
    return new Response(reply.body ?? '', { status: reply.status, headers: reply.headers });
  };
  return { fetch, calls };
}

/** A deployment with the switch ON that behaves exactly as R-3 / R-4 say. */
const switchOn: Handler = (path, hasSession) => {
  if (path === OWNER_PAGE_PATH) return PAGE_503;
  if (path === PROBE_API_PATH) return hasSession ? API_503 : { status: 404 };
  return { status: 200, body: 'ok' };
};

/** The same deployment with the switch OFF. */
const switchOff: Handler = (path) => {
  if (path === OWNER_PAGE_PATH) return { status: 307, headers: { location: '/login' } };
  if (path === PROBE_API_PATH) return { status: 404 };
  return { status: 200, body: 'ok' };
};

function deps(handler: Handler, clock = { t: 0 }): ProbeDeps & { calls: Call[]; sleeps: number[] } {
  const { fetch, calls } = fakeFetch(handler);
  const sleeps: number[] = [];
  return {
    fetch,
    calls,
    sleeps,
    now: () => clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock.t += ms;
    },
  };
}

async function run(argv: string[], d: ProbeDeps): Promise<{ code: number; out: string }> {
  let out = '';
  const code = await runCli(argv, d, (t) => {
    out += t;
  });
  return { code, out };
}

describe('parseArgs', () => {
  it('accepts the minimal on and off forms', () => {
    expect(parseArgs([`--base-url=${BASE}`, '--expect=on'])).toEqual({
      ok: true,
      options: { baseUrl: BASE, expect: 'on', customerPaths: [], waitSeconds: 0 },
    });
    const off = parseArgs(['--base-url', `${BASE}/`, '--expect', 'off', '--wait=120']);
    expect(off).toEqual({ ok: true, options: { baseUrl: BASE, expect: 'off', customerPaths: [], waitSeconds: 120 } });
  });

  it('collects repeated customer paths', () => {
    const r = parseArgs([`--base-url=${BASE}`, '--expect=on', `--customer-path=${BOOKING}`, `--customer-path=${SITE}`]);
    expect(r.ok && r.options.customerPaths).toEqual([BOOKING, SITE]);
  });

  it.each([
    [[], '--base-url is required'],
    [[`--base-url=${BASE}`], '--expect is required'],
    [[`--base-url=${BASE}`, '--expect=maybe'], '--expect must be on or off'],
    [['--base-url=http://probe-target.example.com', '--expect=on'], 'https'],
    [[`--base-url=${BASE}/path`, '--expect=on'], 'no path'],
    [[`--base-url=${BASE}`, '--expect=on', '--wait=301'], '--wait must be'],
    [[`--base-url=${BASE}`, '--expect=on', '--wait=-1'], '--wait must be'],
    [[`--base-url=${BASE}`, '--expect=on', '--expect=off'], 'more than once'],
    [[`--base-url=${BASE}`, '--expect=on', '--bypass=x'], 'Unknown option --bypass'],
    [[`--base-url=${BASE}`, '--expect=on', 'stray'], 'positional'],
    [[`--base-url=${BASE}`, '--expect=on', '--customer-path=/business-os'], '--customer-path must be'],
  ])('rejects %j', (argv, message) => {
    const r = parseArgs(argv as string[]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });

  it('never echoes a rejected value', () => {
    const r = parseArgs(['--base-url=https://user:hunter2@probe-target.example.com', '--expect=on']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).not.toContain('hunter2');
  });
});

describe('isAcceptableCustomerPath', () => {
  it.each(['/book', '/book/joe', BOOKING, SITE, '/invite', '/payments/success', '/account-deleted'])(
    'accepts the customer surface %s',
    (p) => expect(isAcceptableCustomerPath(p)).toBe(true),
  );
  it.each(['/business-os', '/admin', '/', '/api/book/x', 'book', '//evil.example.com/book/x', '/book/x?y=1', '/book/x#y', '/book/../admin', '/book/ x'])(
    'refuses %s',
    (p) => expect(isAcceptableCustomerPath(p)).toBe(false),
  );
  // SA MM-2 B-1: /go/ records a click (and answers 302); the others carry a token.
  it.each(['/go/abc', '/invoice/tok_abc', '/proposal/x', '/consent/x'])('refuses the recording or token-bearing surface %s', (p) =>
    expect(isAcceptableCustomerPath(p)).toBe(false),
  );
});

describe('switch ON', () => {
  it('passes every check against a deployment that behaves as R-3 and R-4 say', async () => {
    const d = deps(switchOn);
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=on', `--customer-path=${BOOKING}`, `--customer-path=${SITE}`], d);
    expect(out).toContain('RESULT: PASS (7 checks)');
    expect(code).toBe(0);
    expect(out).toContain('PASS  MP-1  Owner page, signed out: 503, Retry-After 1800, no-store, noindex');
    expect(out).toContain('PASS  MP-2  Owner API call with a session: 503 JSON');
  });

  it('sends GET only, never follows redirects, and sends the made-up session cookie only on MP-2', async () => {
    const d = deps(switchOn);
    await run([`--base-url=${BASE}`, '--expect=on', `--customer-path=${BOOKING}`], d);
    expect(d.calls.map((c) => c.path)).toEqual([OWNER_PAGE_PATH, PROBE_API_PATH, PROBE_API_PATH, SIGN_IN_PATH, DEFAULT_CUSTOMER_PATH, BOOKING]);
    for (const c of d.calls) {
      expect(c.init.method).toBe('GET');
      expect(c.init.redirect).toBe('manual');
      expect(c.init.body).toBeUndefined();
      const h = c.init.headers as Record<string, string>;
      expect(h['User-Agent']).toBe(PROBE_USER_AGENT);
      expect(h.Authorization).toBeUndefined();
    }
    const withCookie = d.calls.filter((c) => (c.init.headers as Record<string, string>).Cookie !== undefined);
    expect(withCookie).toHaveLength(1);
    expect(withCookie[0].path).toBe(PROBE_API_PATH);
    expect((withCookie[0].init.headers as Record<string, string>).Cookie).toBe(PROBE_SESSION_COOKIE);
  });

  it('the probe cookie matches the gate session pattern and names no project', () => {
    const name = PROBE_SESSION_COOKIE.split('=')[0];
    expect(name).toMatch(/^sb-.+-auth-token(\.\d+)?$/);
    expect(name).toBe('sb-maintenance-probe-auth-token');
  });

  it.each<[string, Handler, string]>([
    ['owner page is 200 (switch not on)', (p, s) => (p === OWNER_PAGE_PATH ? { status: 200 } : switchOn(p, s)), 'FAIL  MP-1'],
    ['owner page redirects', (p, s) => (p === OWNER_PAGE_PATH ? { status: 307, headers: { location: '/login' } } : switchOn(p, s)), 'FAIL  MP-1'],
    ['Retry-After wrong', (p, s) => (p === OWNER_PAGE_PATH ? { ...PAGE_503, headers: { ...PAGE_503.headers, 'retry-after': '60' } } : switchOn(p, s)), 'Retry-After is not 1800'],
    ['no no-store', (p, s) => (p === OWNER_PAGE_PATH ? { ...PAGE_503, headers: { ...PAGE_503.headers, 'cache-control': 'public, max-age=60' } } : switchOn(p, s)), 'Cache-Control lacks no-store'],
    ['no noindex', (p, s) => (p === OWNER_PAGE_PATH ? { ...PAGE_503, body: '<html></html>' } : switchOn(p, s)), 'no robots noindex'],
    ['a cookie is set', (p, s) => (p === OWNER_PAGE_PATH ? { ...PAGE_503, headers: { ...PAGE_503.headers, 'set-cookie': 'a=b' } } : switchOn(p, s)), 'sets a cookie'],
    ['API 503 is HTML', (p, s) => (p === PROBE_API_PATH && s ? { ...PAGE_503 } : switchOn(p, s)), 'not application/json'],
    ['page has no charset', (p, s) => (p === OWNER_PAGE_PATH ? { ...PAGE_503, headers: { ...PAGE_503.headers, 'content-type': 'text/html' } } : switchOn(p, s)), 'not text/html; charset=utf-8'],
    ['API body has extra fields', (p, s) => (p === PROBE_API_PATH && s ? { ...API_503, body: JSON.stringify({ success: false, error: 'maintenance', details: 'x' }) } : switchOn(p, s)), 'not exactly { success: false, error }'],
    ['API with a session not gated', (p, s) => (p === PROBE_API_PATH ? { status: 404 } : switchOn(p, s)), 'FAIL  MP-2'],
    ['API without a session gated', (p, s) => (p === PROBE_API_PATH ? API_503 : switchOn(p, s)), 'FAIL  MP-3'],
    ['sign-in gated', (p, s) => (p === SIGN_IN_PATH ? PAGE_503 : switchOn(p, s)), 'FAIL  MP-4'],
    ['built-in customer page gated', (p, s) => (p === DEFAULT_CUSTOMER_PATH ? PAGE_503 : switchOn(p, s)), 'FAIL  MP-5'],
    ['given customer page gated', (p, s) => (p === BOOKING ? PAGE_503 : switchOn(p, s)), 'FAIL  MP-6.1'],
    ['given customer page redirects', (p, s) => (p === BOOKING ? { status: 302, headers: { location: '/x' } } : switchOn(p, s)), 'FAIL  MP-6.1'],
    ['network failure', (p, s) => (p === SIGN_IN_PATH ? 'network' : switchOn(p, s)), 'no answer (timeout or network)'],
  ])('fails when %s', async (_name, handler, marker) => {
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=on', `--customer-path=${BOOKING}`], deps(handler));
    expect(code).toBe(1);
    expect(out).toContain(marker);
    expect(out).toContain('RESULT: FAIL');
  });
});

describe('switch OFF', () => {
  it('passes against a deployment with the switch off', async () => {
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=off', `--customer-path=${BOOKING}`], deps(switchOff));
    expect(out).toContain('RESULT: PASS (6 checks)');
    expect(code).toBe(0);
  });

  it.each<[string, Handler, string]>([
    ['owner page still 503', (p, s) => (p === OWNER_PAGE_PATH ? PAGE_503 : switchOff(p, s)), 'FAIL  MP-1'],
    ['owner API still 503', (p, s) => (p === PROBE_API_PATH && s ? API_503 : switchOff(p, s)), 'FAIL  MP-2'],
    ['customer page 404', (p, s) => (p === BOOKING ? { status: 404 } : switchOff(p, s)), 'FAIL  MP-6.1'],
  ])('fails when %s', async (_name, handler, marker) => {
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=off', `--customer-path=${BOOKING}`], deps(handler));
    expect(code).toBe(1);
    expect(out).toContain(marker);
  });
});

describe('--wait', () => {
  it('re-checks the owner page every step until the switch shows on, then runs the checks', async () => {
    let ownerHits = 0;
    const flipsOnThirdLook: Handler = (p, s) => {
      if (p === OWNER_PAGE_PATH) {
        ownerHits += 1;
        return ownerHits >= 3 ? PAGE_503 : { status: 200 };
      }
      return switchOn(p, s);
    };
    const d = deps(flipsOnThirdLook);
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=on', '--wait=60'], d);
    expect(d.sleeps).toEqual([WAIT_STEP_MS, WAIT_STEP_MS]);
    expect(out).toContain('waited 10 s');
    expect(code).toBe(0);
  });

  it('gives up at the limit and the checks then fail', async () => {
    const d = deps(switchOff);
    const { code, out } = await run([`--base-url=${BASE}`, '--expect=on', '--wait=12'], d);
    expect(d.sleeps).toEqual([WAIT_STEP_MS, WAIT_STEP_MS]);
    expect(out).toContain('gave up waiting after 10 s');
    expect(code).toBe(1);
  });

  it('does not wait when not asked', async () => {
    const d = deps(switchOn);
    await run([`--base-url=${BASE}`, '--expect=on'], d);
    expect(d.sleeps).toEqual([]);
  });
});

describe('report hygiene', () => {
  it('never prints the base URL, a given customer path or server text', async () => {
    const leaky: Handler = (p, s) => (p === BOOKING ? { status: 500, body: 'SERVER-SECRET-TEXT' } : switchOn(p, s));
    const { out } = await run([`--base-url=${BASE}`, '--expect=on', `--customer-path=${BOOKING}`, `--customer-path=${SITE}`], deps(leaky));
    expect(out).not.toContain('probe-target');
    expect(out).not.toContain('secret-code');
    expect(out).not.toContain('joes-barber');
    expect(out).not.toContain('SERVER-SECRET-TEXT');
    expect(out).not.toContain(PROBE_SESSION_COOKIE);
  });

  it('a network error message carrying the URL is not printed', async () => {
    const { out } = await run([`--base-url=${BASE}`, '--expect=on'], deps(() => 'network'));
    expect(out).not.toContain('probe-target');
  });

  it('a usage error prints the usage and sends nothing', async () => {
    const d = deps(switchOn);
    const { code, out } = await run(['--expect=on'], d);
    expect(code).toBe(2);
    expect(out).toContain('Usage: npm run -s maintenance:probe');
    expect(d.calls).toHaveLength(0);
  });

  it('formatReport counts failures', () => {
    const text = formatReport({
      expect: 'off',
      waited: null,
      checks: [
        { id: 'MP-1', label: 'a', pass: true, detail: 'x' },
        { id: 'MP-2', label: 'b', pass: false, detail: 'y' },
      ],
      exitCode: 1,
    });
    expect(text).toContain('RESULT: FAIL (1 of 2 checks failed)');
  });
});
