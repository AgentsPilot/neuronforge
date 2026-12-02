/**
 * @jest-environment jsdom
 *
 * U-2: the Danger zone's "Contact us" mailto reads the `support_email` setting
 * through the real `useSupportEmail` hook (SUPPORT_EMAIL_CONFIG SE-2, SE-10).
 * Only `fetch` is mocked. The hook holds one value per page load, so each case
 * is a fresh page: the panel, React and Testing Library from a new module
 * registry. Reserved example domains only; the default is imported.
 */

import type * as React from 'react';
import type * as RTL from '@testing-library/react';

// A fresh Testing Library may not register its cleanup hook inside a test.
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';

// Each case loads the panel from a fresh module registry (~2.5 s cold), too
// close to Jest's 5 s default under the parallel gate. Same budget as the
// TestAccountCleanupPanel render suites beside this one.
jest.setTimeout(30_000);

jest.mock('@/components/business-os/data-export/DownloadMyDataButton', () => ({
  DownloadMyDataButton: () => null,
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }) }));
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  logger.child = () => logger;
  // LanguageContext logs through `clientLogger`.
  return { createLogger: () => logger, clientLogger: logger };
});

import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';

const CONFIGURED = 'name@team.example';
const SUPPORT_URL = '/api/system-config?category=support';

interface Page {
  react: typeof React;
  rtl: typeof RTL;
  panel: typeof import('@/components/business-os/purge/DangerZonePanel');
}

const pages: Page[] = [];
function freshPage(): Page {
  let page: Page | undefined;
  jest.isolateModules(() => {
    page = {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      react: require('react'),
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      rtl: require('@testing-library/react'),
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolateModules needs require
      panel: require('@/components/business-os/purge/DangerZonePanel'),
    };
  });
  pages.push(page!);
  return page!;
}

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
});
afterEach(() => {
  for (const page of pages.splice(0)) page.rtl.cleanup();
});

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function contactHref({ react, rtl, panel }: Page): () => string | null {
  rtl.render(react.createElement(panel.ErasureRequestContent));
  return () => rtl.screen.getByRole('link', { name: 'Contact us' }).getAttribute('href');
}

describe('U-2: the Danger zone "Contact us" reads support_email', () => {
  it('shows the default before the answer, then the configured address', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementation((url: string) => (url === SUPPORT_URL ? new Promise((r) => (resolve = r)) : Promise.resolve(reply(404, {}))));
    const page = freshPage();
    const href = contactHref(page);

    expect(href()).toBe(`mailto:${DEFAULT_SUPPORT_EMAIL}`);
    await page.rtl.act(async () => {
      resolve(reply(200, { support_email: CONFIGURED }));
    });
    await page.rtl.waitFor(() => expect(href()).toBe(`mailto:${CONFIGURED}`));
    expect(fetchMock.mock.calls.filter(([url]) => url === SUPPORT_URL)).toHaveLength(1);
  });

  it.each([
    ['a 500', () => Promise.resolve(reply(500, { success: false, error: 'Failed to fetch configuration' }))],
    ['no row', () => Promise.resolve(reply(200, {}))],
    ['an invalid value', () => Promise.resolve(reply(200, { support_email: 'Team <name@team.example>' }))],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('keeps the default after %s, never an empty mailto', async (_label, impl) => {
    fetchMock.mockImplementation(impl);
    const page = freshPage();
    const href = contactHref(page);

    await page.rtl.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await page.rtl.act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(href()).toBe(`mailto:${DEFAULT_SUPPORT_EMAIL}`);
    expect(href()).not.toBe('mailto:');
  });
});
