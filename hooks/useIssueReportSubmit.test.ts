/**
 * How the form reads the submit route's answer (user side workplan tasks A.9,
 * A.10; SA RC-3). The window comes from the `window` field, never from
 * `retryAfterSeconds`. `fetch` is a stub; no network.
 */

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger, clientLogger: logger };
});

import { ISSUE_REPORT_SUBMIT_URL, postIssueReport } from './useIssueReportSubmit';

const payload = { message: 'The total is wrong here', categoryHint: null, page: '/business-os/money' };

function answer(status: number, body: unknown) {
  return jest.fn().mockResolvedValue({ status, json: async () => body } as unknown as Response);
}

describe('postIssueReport', () => {
  it('posts once, JSON, to the submit route', async () => {
    const fetchImpl = answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } });
    await postIssueReport(payload, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ISSUE_REPORT_SUBMIT_URL);
    expect(init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(init.body)).toEqual(payload);
  });

  it('201 with a well-formed reference: sent', async () => {
    await expect(postIssueReport(payload, answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }))).resolves.toEqual({ kind: 'sent', reference: 'R-7K3M9Q2X' });
  });

  it('201 without a usable reference: not stored (never a fake success)', async () => {
    await expect(postIssueReport(payload, answer(201, { success: true, data: { reference: 'nope' } }))).resolves.toEqual({ kind: 'not_stored' });
  });

  it.each([
    [{ code: 'issue_report_rate_limited', window: 'hourly', retryAfterSeconds: 99999 }, 'hourly'],
    [{ code: 'issue_report_rate_limited', window: 'daily', retryAfterSeconds: 5 }, 'daily'],
    [{ code: 'issue_report_rate_limited', retryAfterSeconds: 80000 }, 'hourly'],
  ])('429 %j: the %s banner, from window only', async (body, window) => {
    await expect(postIssueReport(payload, answer(429, body))).resolves.toEqual({ kind: 'rate_limited', window });
  });

  it.each([500, 400, 404, 413])('%i: not stored', async (status) => {
    await expect(postIssueReport(payload, answer(status, { code: 'x' }))).resolves.toEqual({ kind: 'not_stored' });
  });

  it('no answer at all, or an unreadable body: not stored', async () => {
    await expect(postIssueReport(payload, jest.fn().mockRejectedValue(new TypeError('Failed to fetch')))).resolves.toEqual({ kind: 'not_stored' });
    const bad = jest.fn().mockResolvedValue({ status: 500, json: async () => { throw new Error('html'); } } as unknown as Response);
    await expect(postIssueReport(payload, bad)).resolves.toEqual({ kind: 'not_stored' });
  });
});
