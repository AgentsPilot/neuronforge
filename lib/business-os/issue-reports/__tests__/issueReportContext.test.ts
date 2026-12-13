/**
 * The one shape of `issue_reports.context` (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-7, D-8; SA RC-8,
 * OQ-S19 b). The largest allowed context fits the 32 KiB CHECK with room for
 * jsonb's spaces; unknown keys are stripped; removals delete their fields.
 */

import {
  ISSUE_REPORT_BUFFER_MAX,
  ISSUE_REPORT_CONTEXT_CAPS,
  ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES,
  ISSUE_REPORT_REMOVABLE_KEYS,
  applyIssueReportRemovals,
  issueReportBrowserContextSchema,
  issueReportContextBytes,
  type IssueReportStoredContext,
} from '../issueReportContext';
import { ISSUE_REPORT_CONTEXT_MAX_BYTES } from '../issueReportModel';

/** Four UTF-8 bytes per code point: the worst case for size. */
const wide = (n: number) => '😀'.repeat(n);

function largestContext(): IssueReportStoredContext {
  const caps = ISSUE_REPORT_CONTEXT_CAPS;
  return {
    device: {
      browser: wide(caps.browser),
      browserVersion: wide(caps.browserVersion),
      os: wide(caps.os),
      deviceClass: 'desktop',
      viewport: { width: 20000, height: 20000 },
    },
    ui: { language: 'he', direction: 'rtl' },
    errors: Array.from({ length: ISSUE_REPORT_BUFFER_MAX }, () => ({
      type: wide(caps.errorType),
      message: wide(caps.errorMessage),
      frames: Array.from({ length: caps.errorFrames }, () => wide(caps.errorFrame)),
      at: wide(caps.at),
    })),
    failedRequests: Array.from({ length: ISSUE_REPORT_BUFFER_MAX }, () => ({
      method: wide(caps.method),
      path: wide(caps.path),
      otherOrigin: false,
      status: 999,
      correlationId: wide(caps.correlationId),
      at: wide(caps.at),
    })),
    removed: [],
    appVersion: wide(caps.appVersion),
    timezone: wide(caps.timezone),
    plan: wide(caps.plan),
  };
}

describe('size (SA RC-8)', () => {
  it('the largest allowed context fits the store budget, which is under the 32 KiB CHECK', () => {
    const largest = largestContext();
    expect(issueReportBrowserContextSchema.safeParse(largest).success).toBe(true);
    expect(issueReportContextBytes(largest)).toBeLessThanOrEqual(ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES);
    expect(ISSUE_REPORT_CONTEXT_STORE_BUDGET_BYTES).toBeLessThan(ISSUE_REPORT_CONTEXT_MAX_BYTES);
  });

  it('one code point over a cap is refused', () => {
    const tooLong = { errors: [{ type: 'x', message: 'y'.repeat(ISSUE_REPORT_CONTEXT_CAPS.errorMessage + 1), at: 'z' }] };
    expect(issueReportBrowserContextSchema.safeParse(tooLong).success).toBe(false);
  });

  it(`more than ${ISSUE_REPORT_BUFFER_MAX} entries in a buffer is refused`, () => {
    const entry = { method: 'GET', path: '/x', otherOrigin: false, status: 500, correlationId: null, at: 'z' };
    expect(issueReportBrowserContextSchema.safeParse({ failedRequests: Array(ISSUE_REPORT_BUFFER_MAX + 1).fill(entry) }).success).toBe(false);
  });
});

describe('shape', () => {
  it('unknown keys are stripped, and the server stamps cannot be sent by the browser (D-7)', () => {
    const parsed = issueReportBrowserContextSchema.parse({ appVersion: 'forged', timezone: 'X', plan: 'Y', other: 1, ui: { language: 'en', direction: 'ltr', extra: 2 } });
    expect(parsed).toEqual({ ui: { language: 'en', direction: 'ltr' } });
  });

  it('removed: the six keys only, no duplicates', () => {
    expect(issueReportBrowserContextSchema.safeParse({ removed: [...ISSUE_REPORT_REMOVABLE_KEYS] }).success).toBe(true);
    expect(issueReportBrowserContextSchema.safeParse({ removed: ['plan', 'plan'] }).success).toBe(false);
    expect(issueReportBrowserContextSchema.safeParse({ removed: ['cookies'] }).success).toBe(false);
  });
});

describe('applyIssueReportRemovals (D-8)', () => {
  it.each(ISSUE_REPORT_REMOVABLE_KEYS.map((key) => [key]))('removing %s deletes its field and keeps the key', (key) => {
    const full = largestContext();
    const out = applyIssueReportRemovals({ ...full, removed: [key] }) as Record<string, unknown>;
    const field = { device: 'device', language: 'ui', timezone: 'timezone', plan: 'plan', errors: 'errors', requests: 'failedRequests' }[key];
    expect(out).not.toHaveProperty(field);
    expect(out.removed).toEqual([key]);
  });

  it('an empty removed list is dropped', () => {
    expect(applyIssueReportRemovals({ removed: [] })).toEqual({});
  });
});
