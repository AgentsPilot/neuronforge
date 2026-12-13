/**
 * The submit body (user side workplan task D.3, D-5, D-8; requirement 2.3:
 * "Each removable item can be removed and is then not sent (test proves the
 * payload)").
 */

import { buildIssueReportPayload, type IssueReportPayloadInput } from '../issueReportPayload';
import { ISSUE_REPORT_REMOVABLE_KEYS, issueReportBrowserContextSchema, type IssueReportRemovableKey } from '../issueReportContext';

const base = (over: Partial<IssueReportPayloadInput> = {}): IssueReportPayloadInput => ({
  message: 'The total on this order is wrong',
  categoryHint: 'bug',
  page: '/business-os/crm/contacts/3f9c1111-2222-4333-8444-55555555a12e',
  contextEnabled: true,
  device: { browser: 'Chrome', browserVersion: '131', os: 'macOS', deviceClass: 'desktop', viewport: { width: 1440, height: 900 } },
  ui: { language: 'en', direction: 'ltr' },
  errors: [{ type: 'TypeError', message: 'x', at: '2026-12-11T10:00:00.000Z' }],
  failedRequests: [{ method: 'POST', path: '/api/x', otherOrigin: false, status: 500, correlationId: null, at: '2026-12-11T10:00:00.000Z' }],
  removed: new Set(),
  ...over,
});

const FIELD: Record<IssueReportRemovableKey, string | null> = {
  device: 'device',
  language: 'ui',
  timezone: null,
  plan: null,
  errors: 'errors',
  requests: 'failedRequests',
};

describe('buildIssueReportPayload', () => {
  it('the page is the path with ids replaced (D-5)', () => {
    expect(buildIssueReportPayload(base()).page).toBe('/business-os/crm/contacts/:id');
    expect(buildIssueReportPayload(base({ page: 'https://app.example.com/business-os/money?x=1' })).page).toBe('/business-os/money');
  });

  it('M2 off: no context at all', () => {
    expect(buildIssueReportPayload(base({ contextEnabled: false }))).toEqual({
      message: 'The total on this order is wrong',
      categoryHint: 'bug',
      page: '/business-os/crm/contacts/:id',
    });
  });

  it('nothing removed: every browser item is sent, no removed list, and it passes the route schema', () => {
    const body = buildIssueReportPayload(base());
    expect(Object.keys(body.context ?? {}).sort()).toEqual(['device', 'errors', 'failedRequests', 'ui']);
    expect(issueReportBrowserContextSchema.safeParse(body.context).success).toBe(true);
  });

  it.each(ISSUE_REPORT_REMOVABLE_KEYS.map((key) => [key]))('removing %s: its value is not in the payload and its key is listed', (key) => {
    const body = buildIssueReportPayload(base({ removed: new Set([key]) }));
    const field = FIELD[key];
    if (field) expect(body.context).not.toHaveProperty(field);
    expect(body.context?.removed).toEqual([key]);
  });

  it('removing all six: only the removed list travels, in the form order', () => {
    const body = buildIssueReportPayload(base({ removed: new Set([...ISSUE_REPORT_REMOVABLE_KEYS].reverse()) }));
    expect(body.context).toEqual({ removed: [...ISSUE_REPORT_REMOVABLE_KEYS] });
    expect(JSON.stringify(body)).not.toContain('Chrome');
    expect(JSON.stringify(body)).not.toContain('TypeError');
  });
});
