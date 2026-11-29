/**
 * @jest-environment jsdom
 *
 * The browser read of the support address (SUPPORT_EMAIL_CONFIG SE-10, SA
 * C-5, W-1, W-2; test plan H-1 to H-6).
 *
 * The hook holds module-level state (one fetch per page load), so each case
 * loads a fresh copy of it, together with React and Testing Library, through
 * `jest.isolateModules`: a fresh page. `fetch` is mocked; no test reaches the
 * network. Reserved example domains only; the default is imported.
 */

import { TextDecoder, TextEncoder } from 'util';
import type * as React from 'react';
import type * as RTL from '@testing-library/react';
import type * as ReactDOMServer from 'react-dom/server';

// Each fresh page loads its own Testing Library, which may not register its
// cleanup hook from inside a test, so cleanup is called here instead. The
// browser build of react-dom/server needs the encoders jsdom does not provide.
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';
Object.assign(globalThis, { TextEncoder, TextDecoder });

const mockLogged: Array<{ level: string; args: unknown[] }> = [];
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = {};
  for (const level of ['debug', 'info', 'warn', 'error']) {
    logger[level] = (...args: unknown[]) => mockLogged.push({ level, args });
  }
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';

const CONFIGURED = 'name@team.example';
const URL = '/api/system-config?category=support';

interface Page {
  react: typeof React;
  rtl: typeof RTL;
  server: typeof ReactDOMServer;
  hook: typeof import('./useSupportEmail');
}

/** A fresh page: the hook, React and Testing Library from one new module registry. */
function freshPage(): Page {
  let page: Page | undefined;
  jest.isolateModules(() => {
    page = {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      react: require('react'),
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      rtl: require('@testing-library/react'),
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      server: require('react-dom/server'),
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      hook: require('./useSupportEmail'),
    };
  });
  pages.push(page!);
  return page!;
}

const pages: Page[] = [];
afterEach(() => {
  for (const page of pages.splice(0)) page.rtl.cleanup();
});

const fetchMock = jest.fn();
const originalFetch = (globalThis as { fetch?: unknown }).fetch;

function reply(status: number, body: unknown, opts: { notJson?: boolean } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (opts.notJson) throw new SyntaxError('Unexpected token <');
      return body;
    },
  };
}

beforeEach(() => {
  mockLogged.length = 0;
  fetchMock.mockReset();
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
});

afterAll(() => {
  (globalThis as { fetch?: unknown }).fetch = originalFetch;
});

describe('useSupportEmail', () => {
  it('H-1, H-2: the default on the first render, then the configured value', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const { rtl, hook } = freshPage();

    const { result } = rtl.renderHook(() => hook.useSupportEmail());
    expect(result.current).toBe(DEFAULT_SUPPORT_EMAIL);

    await rtl.act(async () => {
      resolve(reply(200, { support_email: CONFIGURED }));
    });
    await rtl.waitFor(() => expect(result.current).toBe(CONFIGURED));
  });

  it('H-2: a padded configured value is shown trimmed', async () => {
    fetchMock.mockResolvedValue(reply(200, { support_email: `  ${CONFIGURED} ` }));
    const { rtl, hook } = freshPage();

    const { result } = rtl.renderHook(() => hook.useSupportEmail());
    await rtl.waitFor(() => expect(result.current).toBe(CONFIGURED));
  });

  it('H-3: two consumers and a re-render share ONE fetch, to exactly the support category', async () => {
    fetchMock.mockResolvedValue(reply(200, { support_email: CONFIGURED }));
    const { rtl, hook } = freshPage();

    const first = rtl.renderHook(() => hook.useSupportEmail());
    const second = rtl.renderHook(() => hook.useSupportEmail());
    await rtl.waitFor(() => expect(first.result.current).toBe(CONFIGURED));
    expect(second.result.current).toBe(CONFIGURED);
    first.rerender();
    second.rerender();
    // A consumer that mounts later on the same page reads the held value at once.
    const late = rtl.renderHook(() => hook.useSupportEmail());
    expect(late.result.current).toBe(CONFIGURED);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(URL);
    expect(hook.SUPPORT_EMAIL_URL).toBe(URL);
  });

  it.each([
    ['a 401', () => Promise.resolve(reply(401, { success: false, error: 'Unauthorized' }))],
    ['a 500', () => Promise.resolve(reply(500, { success: false, error: 'Failed to fetch configuration' }))],
    ['a rejected fetch', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a body that is not JSON', () => Promise.resolve(reply(200, null, { notJson: true }))],
    ['an empty body (no row)', () => Promise.resolve(reply(200, {}))],
    ['an empty value', () => Promise.resolve(reply(200, { support_email: '' }))],
    ['an invalid value', () => Promise.resolve(reply(200, { support_email: 'a@team.example, b@team.example' }))],
    ['a non-string value', () => Promise.resolve(reply(200, { support_email: 42 }))],
    ['an array body', () => Promise.resolve(reply(200, [CONFIGURED]))],
  ])('H-4: %s keeps the default, never empty, and makes no second fetch', async (_label, impl) => {
    fetchMock.mockImplementation(impl);
    const { rtl, hook } = freshPage();

    const { result, rerender } = rtl.renderHook(() => hook.useSupportEmail());
    await rtl.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await rtl.act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    rerender();
    rtl.renderHook(() => hook.useSupportEmail());

    expect(result.current).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(result.current).not.toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('H-4: no global fetch keeps the default and logs a reason', async () => {
    delete (globalThis as { fetch?: unknown }).fetch;
    const { rtl, hook } = freshPage();

    const { result } = rtl.renderHook(() => hook.useSupportEmail());
    await rtl.act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(mockLogged.some((line) => line.level === 'warn' && JSON.stringify(line.args).includes('no_fetch'))).toBe(true);
  });

  it('H-5 (W-1): the server render gives the default and makes no fetch call', () => {
    const { react, server, hook } = freshPage();
    function Probe(): React.ReactElement {
      return react.createElement('a', { href: `mailto:${hook.useSupportEmail()}` }, 'Contact us');
    }

    const html = server.renderToString(react.createElement(Probe));

    expect(html).toContain(`mailto:${DEFAULT_SUPPORT_EMAIL}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('H-6: no log line holds an address', async () => {
    for (const impl of [
      () => Promise.resolve(reply(200, { support_email: CONFIGURED })),
      () => Promise.resolve(reply(200, { support_email: 'Team <name@team.example>' })),
      () => Promise.resolve(reply(500, {})),
    ]) {
      fetchMock.mockReset().mockImplementation(impl);
      const { rtl, hook } = freshPage();
      rtl.renderHook(() => hook.useSupportEmail());
      await rtl.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await rtl.act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }

    expect(mockLogged.length).toBeGreaterThan(0);
    expect(JSON.stringify(mockLogged)).not.toContain('@');
  });
});
