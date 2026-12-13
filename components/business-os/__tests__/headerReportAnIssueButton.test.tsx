/**
 * @jest-environment jsdom
 *
 * The "Report an issue" button in the header (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md task A.4; mockup M-1;
 * deviation X-3; SA RC-2). Drawn only when the server says the feature is open
 * for this account; just before the settings control; the flag icon only at
 * every width (Offir 2026-12-11), named by aria-label and a tooltip. Rendered to static markup with the
 * header's seams mocked, as headerWearsTheOwnersInitials.test.tsx does.
 */

import React from 'react';
import { TextEncoder } from 'util';

Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder, configurable: true });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderToStaticMarkup } = require('react-dom/server') as typeof import('react-dom/server');

jest.mock('@/lib/design-system-v2', () => ({ useV2Theme: () => ({ mode: 'light', toggleMode: () => {} }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/business-os' }));
jest.mock('@/lib/business-os/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en', setLanguage: () => {}, t: (k: string) => k }),
}));
const mockDrawer = jest.fn((_props: unknown) => null);
jest.mock('@/components/business-os/lazyDialogs', () => ({
  LazySchedulingDialog: () => null,
  LazyIssueReportDrawer: (props: unknown) => mockDrawer(props),
}));

import { BusinessOSHeader } from '@/components/business-os/BusinessOSHeader';
import { ISSUE_REPORTING_CLOSED } from '@/lib/business-os/issue-reports/issueReportAccessView';

let consoleError: jest.SpyInstance;
beforeEach(() => {
  consoleError = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('useLayoutEffect does nothing on the server')) return;
    throw new Error(`unexpected console.error: ${String(args[0])}`);
  });
});
afterEach(() => {
  consoleError.mockRestore();
  mockDrawer.mockClear();
});

const OPEN = { enabled: true, contextEnabled: false, screenshotEnabled: false, canEmailCopy: true, accountIdShort: '3f9c…a12e' };

describe('the Report an issue button', () => {
  it('closed (the default): no button and no drawer', () => {
    const html = renderToStaticMarkup(<BusinessOSHeader />);
    expect(html).not.toContain('issue-report-button');
    expect(mockDrawer).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(<BusinessOSHeader issueReporting={ISSUE_REPORTING_CLOSED} />)).not.toContain('issue-report-button');
  });

  it('open: the flag icon only at every width (Offir 2026-12-11), its name as aria-label and tooltip, and the drawer rendered closed', () => {
    const html = renderToStaticMarkup(<BusinessOSHeader issueReporting={OPEN} />);
    expect(html).toContain('data-testid="issue-report-button"');
    expect(html).toContain('aria-label="issueReport.button"');
    expect(html).toContain('title="issueReport.button"');
    // No visible label: the button holds the icon and nothing else.
    const start = html.indexOf('data-testid="issue-report-button"');
    const button = html.slice(start, html.indexOf('</button>', start));
    expect(button).not.toContain('<span');
    expect(button).not.toContain('>issueReport.button<');
    expect(button).toContain('<svg');
    // Rendered closed, with the server's access passed through.
    expect(mockDrawer).toHaveBeenCalledWith(expect.objectContaining({ isOpen: false, access: OPEN }));
  });

  it('sits just before the settings control', () => {
    const html = renderToStaticMarkup(<BusinessOSHeader issueReporting={OPEN} />);
    const report = html.indexOf('issue-report-button');
    expect(report).toBeGreaterThan(-1);
    // The very next button after this one is the settings control.
    const next = html.indexOf('<button', report);
    expect(html.slice(next, html.indexOf('>', next))).toContain('aria-label="settings.title"');
  });
});
