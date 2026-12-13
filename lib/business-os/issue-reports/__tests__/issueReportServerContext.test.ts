/**
 * What the submit route stores in `issue_reports.context` (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-7, D-8, D-10; SA RC-8,
 * RC-3 b). The reads are injected; no database, no network.
 */

jest.mock('@/lib/repositories/UserPreferencesRepository', () => ({ userPreferencesRepository: { findTimezone: jest.fn() } }));
jest.mock('@/lib/business-os/issue-reports/issueReportPlanLabel', () => ({ readIssueReportPlanLabel: jest.fn() }));

import { buildIssueReportStoredContext, redactIssueReportBrowserContext } from '../issueReportServerContext';
import { ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES, type IssueReportBrowserContext } from '../issueReportContext';
import { ISSUE_REPORT_REDACTED } from '../issueReportRedact';
import type { Logger } from '@/lib/logger';

const USER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const warns: unknown[][] = [];
const logger = { warn: (...a: unknown[]) => warns.push(a), info: jest.fn(), error: jest.fn(), debug: jest.fn(), child: () => logger } as unknown as Logger;

const browser: IssueReportBrowserContext = {
  device: { browser: 'Chrome', browserVersion: '131', os: 'macOS', deviceClass: 'desktop', viewport: { width: 1440, height: 900 } },
  ui: { language: 'he', direction: 'rtl' },
  errors: [{ type: 'TypeError', message: 'failed for maya@example.com', at: '2026-12-11T10:00:00.000Z' }],
  failedRequests: [
    { method: 'post', path: '/api/payments/12345/mark-paid?x=1', otherOrigin: false, status: 500, correlationId: 'abc-123', at: '2026-12-11T10:00:00.000Z' },
    { method: 'GET', path: '/v1/secret/tok_123', otherOrigin: true, status: 403, correlationId: 'not ok!', at: '2026-12-11T10:00:00.000Z' },
  ],
};

const deps = (over: Record<string, unknown> = {}) => ({
  findTimezone: jest.fn().mockResolvedValue({ data: 'Asia/Jerusalem', error: null }),
  readPlan: jest.fn().mockResolvedValue({ ok: true, label: 'Pilot' }),
  appVersion: () => 'abc1234',
  ...over,
});

beforeEach(() => {
  warns.length = 0;
});

describe('buildIssueReportStoredContext', () => {
  it('stamps app version, time zone and plan; redacts again; normalises paths; other origins carry no path', async () => {
    const out = await buildIssueReportStoredContext({ userId: USER, browser, logger }, deps());
    expect(out).toMatchObject({ appVersion: 'abc1234', timezone: 'Asia/Jerusalem', plan: 'Pilot' });
    expect(out?.errors?.[0].message).toBe(`failed for ${ISSUE_REPORT_REDACTED.email}`);
    expect(out?.failedRequests?.[0]).toMatchObject({ method: 'POST', path: '/api/payments/:id/mark-paid', correlationId: 'abc-123' });
    expect(out?.failedRequests?.[1]).toMatchObject({ path: null, otherOrigin: true, correlationId: null });
  });

  it('a NULL timezone is stored as null ("not set")', async () => {
    const out = await buildIssueReportStoredContext({ userId: USER, browser, logger }, deps({ findTimezone: jest.fn().mockResolvedValue({ data: null, error: null }) }));
    expect(out).toHaveProperty('timezone', null);
  });

  it('RC-8: a failed time zone read leaves the key OUT (unknown), logs a warning, and never fails', async () => {
    const out = await buildIssueReportStoredContext(
      { userId: USER, browser, logger },
      deps({ findTimezone: jest.fn().mockResolvedValue({ data: null, error: new Error('db down') }) }),
    );
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty('timezone');
    expect(warns.some(([fields]) => (fields as Record<string, unknown>).code === 'issue_report_timezone_unread')).toBe(true);
  });

  it('RC-8: a failed (even throwing) plan read leaves the plan out', async () => {
    const out = await buildIssueReportStoredContext({ userId: USER, browser, logger }, deps({ readPlan: jest.fn().mockRejectedValue(new Error('x')) }));
    expect(out).not.toHaveProperty('plan');
    expect(warns.some(([fields]) => (fields as Record<string, unknown>).code === 'issue_report_plan_unread')).toBe(true);
  });

  it('D-8: removed time zone and plan are not read at all, and every removed field is gone', async () => {
    const d = deps();
    const out = await buildIssueReportStoredContext(
      { userId: USER, browser: { ...browser, removed: ['timezone', 'plan', 'device', 'errors'] }, logger },
      d,
    );
    expect(d.findTimezone).not.toHaveBeenCalled();
    expect(d.readPlan).not.toHaveBeenCalled();
    for (const key of ['timezone', 'plan', 'device', 'errors']) expect(out).not.toHaveProperty(key);
    expect(out?.removed).toEqual(['timezone', 'plan', 'device', 'errors']);
  });

  it('RC-8 backstop: a context over the byte budget is dropped (null) and logged, never thrown', async () => {
    // The route's schema caps make this unreachable; a value that skipped them proves the backstop.
    const oversized = { ...browser, device: { ...browser.device!, browser: 'x'.repeat(ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES + 1) } };
    const out = await buildIssueReportStoredContext({ userId: USER, browser: oversized, logger }, deps());
    expect(out).toBeNull();
    expect(warns.some(([fields]) => (fields as Record<string, unknown>).code === 'issue_report_context_dropped')).toBe(true);
  });

  it('a long plan name is capped, so one long value never trips the budget', async () => {
    const out = await buildIssueReportStoredContext(
      { userId: USER, browser, logger },
      deps({ readPlan: jest.fn().mockResolvedValue({ ok: true, label: 'p'.repeat(5000) }) }),
    );
    expect(out?.plan?.length).toBe(60);
  });

  it('SA code review 12: a read that never answers is cut at the limit and counted as unread (key absent)', async () => {
    const never = () => new Promise<never>(() => undefined);
    const out = await buildIssueReportStoredContext(
      { userId: USER, browser, logger },
      deps({ findTimezone: jest.fn(never), readPlan: jest.fn(never), readTimeoutMs: 10 }),
    );
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty('timezone');
    expect(out).not.toHaveProperty('plan');
  });

  it('no value from the context reaches a log line', async () => {
    await buildIssueReportStoredContext({ userId: USER, browser, logger }, deps({ findTimezone: jest.fn().mockResolvedValue({ data: null, error: new Error('x') }) }));
    expect(JSON.stringify(warns)).not.toContain('maya');
    expect(JSON.stringify(warns)).not.toContain('Chrome');
  });
});

describe('redactIssueReportBrowserContext', () => {
  it('keeps the closed shape and never adds keys', () => {
    expect(Object.keys(redactIssueReportBrowserContext({ ui: { language: 'en', direction: 'ltr' } }))).toEqual(['ui']);
  });
});
