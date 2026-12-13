/**
 * @jest-environment jsdom
 *
 * The picture upload after the report is stored (user side workplan G.7;
 * SA OQ-S15, code review 9). fetch is a stub; no network.
 */

jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger, clientLogger: logger };
});

import { ISSUE_REPORT_SCREENSHOT_UPLOAD_TIMEOUT_MS, postIssueReportScreenshot } from '../issueReportScreenshotUpload';

const input = { reference: 'R-7K3M9Q2X', jpeg: new Blob([new Uint8Array(4)], { type: 'image/jpeg' }), hidden: true, drawn: false };

describe('postIssueReportScreenshot', () => {
  it('one multipart POST to the reference route with the two flags; 201 is true', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 201 });
    await expect(postIssueReportScreenshot(input, fetchImpl)).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/business-os/issue-reports/R-7K3M9Q2X/screenshot');
    const form = init.body as FormData;
    expect([form.get('hidden'), form.get('drawn')]).toEqual(['true', 'false']);
    expect(init.signal).toBeDefined();
  });

  it('any other status, or no answer, is false (the report stands)', async () => {
    await expect(postIssueReportScreenshot(input, jest.fn().mockResolvedValue({ status: 409 }))).resolves.toBe(false);
    await expect(postIssueReportScreenshot(input, jest.fn().mockRejectedValue(new TypeError('offline')))).resolves.toBe(false);
  });

  it('SA code review 9: a hung upload is aborted at the limit and reads as false', async () => {
    const fetchImpl = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    );
    await expect(postIssueReportScreenshot(input, fetchImpl as unknown as typeof fetch, 20)).resolves.toBe(false);
    expect(ISSUE_REPORT_SCREENSHOT_UPLOAD_TIMEOUT_MS).toBe(20000);
  });
});
