// lib/business-os/issue-reports/issueReportScreenshotUpload.ts
//
// Business OS "Report an issue": send the composed picture after the report
// is stored (user side workplan G.7, D-18; SA OQ-S15, RC-8). The second of the
// two requests; made only after the 201, only when a picture is kept.
// A failure never touches the report: the caller shows "Your report was sent
// without the picture." Logs carry the status only (SG-14).

import { clientLogger } from '@/lib/logger';

/** SA code review 9: a hung upload gives up after this, and the report is "sent without the picture". */
export const ISSUE_REPORT_SCREENSHOT_UPLOAD_TIMEOUT_MS = 20000;

export async function postIssueReportScreenshot(
  input: { reference: string; jpeg: Blob; hidden: boolean; drawn: boolean },
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = ISSUE_REPORT_SCREENSHOT_UPLOAD_TIMEOUT_MS,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const form = new FormData();
  form.append('file', input.jpeg, 'screenshot.jpg');
  form.append('hidden', input.hidden ? 'true' : 'false');
  form.append('drawn', input.drawn ? 'true' : 'false');
  try {
    const response = await fetchImpl(`/api/business-os/issue-reports/${encodeURIComponent(input.reference)}/screenshot`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    if (response.status === 201) return true;
    clientLogger.warn({ status: response.status }, 'Issue report screenshot not attached');
    return false;
  } catch (err) {
    clientLogger.warn({ err }, 'Issue report screenshot not attached: no answer');
    return false;
  } finally {
    clearTimeout(timer);
  }
}
