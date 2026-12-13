/**
 * The context retention batch (user side workplan Phase I, SA RC-13; Offir:
 * 90 days). The daily hour only, bounded, never throws.
 */

jest.mock('@/lib/repositories/IssueReportRepository', () => ({ issueReportRepository: { clearExpiredContextAllAccounts: jest.fn() } }));

import {
  ISSUE_REPORT_CONTEXT_RETENTION_DAYS,
  ISSUE_REPORT_RETENTION_BATCH,
  issueReportContextCutoff,
  runIssueReportContextRetention,
} from '../issueReportRetention';
import type { Logger } from '@/lib/logger';

const logs: unknown[][] = [];
const logger = { info: (...a: unknown[]) => logs.push(['info', ...a]), warn: (...a: unknown[]) => logs.push(['warn', ...a]), error: jest.fn(), debug: jest.fn() } as unknown as Logger;
const IN_HOUR = new Date('2026-12-11T03:20:00.000Z');
const OUT_OF_HOUR = new Date('2026-12-11T04:00:00.000Z');

beforeEach(() => {
  logs.length = 0;
});

describe('runIssueReportContextRetention', () => {
  it('outside the daily hour: does nothing', async () => {
    const clear = jest.fn();
    await expect(runIssueReportContextRetention(logger, { now: () => OUT_OF_HOUR, clear })).resolves.toEqual({ ran: false, cleared: 0, failed: false });
    expect(clear).not.toHaveBeenCalled();
  });

  it('in the hour: one bounded batch with the 90-day cutoff, counts logged', async () => {
    const clear = jest.fn().mockResolvedValue({ data: 7, error: null });
    await expect(runIssueReportContextRetention(logger, { now: () => IN_HOUR, clear })).resolves.toEqual({ ran: true, cleared: 7, failed: false });
    expect(clear).toHaveBeenCalledWith(issueReportContextCutoff(IN_HOUR), ISSUE_REPORT_RETENTION_BATCH);
    expect(ISSUE_REPORT_CONTEXT_RETENTION_DAYS).toBe(90);
    expect(issueReportContextCutoff(IN_HOUR)).toBe('2026-09-12T03:20:00.000Z');
    expect(logs.some(([level, fields]) => level === 'info' && (fields as Record<string, unknown>).cleared === 7)).toBe(true);
  });

  it('a repository error or a throw: failed, never thrown', async () => {
    await expect(runIssueReportContextRetention(logger, { now: () => IN_HOUR, clear: jest.fn().mockResolvedValue({ data: null, error: new Error('x') }) })).resolves.toMatchObject({ failed: true });
    await expect(runIssueReportContextRetention(logger, { now: () => IN_HOUR, clear: jest.fn().mockRejectedValue(new Error('x')) })).resolves.toMatchObject({ failed: true });
  });
});
