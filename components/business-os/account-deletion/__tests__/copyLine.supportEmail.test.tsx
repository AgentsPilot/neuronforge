/**
 * @jest-environment jsdom
 *
 * U-3: the `{support}` mailto of the account-deletion copy (`WithSupport`)
 * reads the `support_email` setting through the real `useSupportEmail` hook
 * (SUPPORT_EMAIL_CONFIG SE-2, SE-10). Only `fetch` is mocked. The hook holds
 * one value per page load, so each case is a fresh page: `copyLine`, React and
 * Testing Library from a new module registry. Reserved example domains only;
 * the default is imported.
 */

import type * as React from 'react';
import type * as RTL from '@testing-library/react';

// A fresh Testing Library may not register its cleanup hook inside a test.
process.env.RTL_SKIP_AUTO_CLEANUP = 'true';

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger };
});

import { DEFAULT_SUPPORT_EMAIL } from '@/lib/business-os/supportContact';

const CONFIGURED = 'name@team.example';
const TEXT = 'If you need help, write to {support} and we will answer.';

interface Page {
  react: typeof React;
  rtl: typeof RTL;
  copy: typeof import('@/components/business-os/account-deletion/copyLine');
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
      copy: require('@/components/business-os/account-deletion/copyLine'),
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

function renderLine({ react, rtl, copy }: Page) {
  const { container } = rtl.render(react.createElement('p', null, react.createElement(copy.WithSupport, { text: TEXT })));
  return () => container.querySelector('a') as HTMLAnchorElement;
}

describe('U-3: WithSupport reads support_email', () => {
  it('shows the default while loading, then the configured address in the href and the text, left to right', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const page = freshPage();
    const link = renderLine(page);

    expect(link()).toHaveProperty('href', `mailto:${DEFAULT_SUPPORT_EMAIL}`);
    expect(link().textContent).toBe(DEFAULT_SUPPORT_EMAIL);

    await page.rtl.act(async () => {
      resolve(reply(200, { support_email: CONFIGURED }));
    });
    await page.rtl.waitFor(() => expect(link().textContent).toBe(CONFIGURED));
    expect(link().getAttribute('href')).toBe(`mailto:${CONFIGURED}`);
    expect(link().getAttribute('dir')).toBe('ltr');
    // The surrounding copy is unchanged.
    expect(link().parentElement?.textContent).toBe(TEXT.replace('{support}', CONFIGURED));
  });

  it.each([
    ['a 401', () => Promise.resolve(reply(401, { success: false, error: 'Unauthorized' }))],
    ['an empty value', () => Promise.resolve(reply(200, { support_email: '' }))],
    ['a comma list', () => Promise.resolve(reply(200, { support_email: 'a@team.example, b@team.example' }))],
  ])('keeps the default after %s, never an empty mailto', async (_label, impl) => {
    fetchMock.mockImplementation(impl);
    const page = freshPage();
    const link = renderLine(page);

    await page.rtl.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await page.rtl.act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(link().getAttribute('href')).toBe(`mailto:${DEFAULT_SUPPORT_EMAIL}`);
    expect(link().textContent).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(link().getAttribute('dir')).toBe('ltr');
  });

  it('line() still leaves {support} in place for WithSupport', () => {
    const { copy } = freshPage();
    expect(copy.line((key, vars) => `${key}:${String(vars?.support)}`, 'k')).toBe('k:{support}');
  });
});
