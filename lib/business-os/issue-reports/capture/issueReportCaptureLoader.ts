// lib/business-os/issue-reports/capture/issueReportCaptureLoader.ts
//
// The ONE place the capture module is loaded, with `import()` (user side
// workplan G.3, B-9; SA RC-6, Phase E condition 2). Called only from click
// handlers: the header's Report an issue button (with the screenshot open)
// and the drawer's "Take it again" and "Hide my details" toggle. So the
// capture code and `modern-screenshot` load on the first tap, in their own
// chunk, never with the page or the drawer.
// `__tests__/issueReportCapture.guard.test.ts` pins that nothing imports the
// capture module statically.

import type * as IssueReportCaptureModule from '@/lib/business-os/issue-reports/capture/issueReportCapture';
import type { IssueReportCaptureResult } from '@/lib/business-os/issue-reports/capture/issueReportCapture';

/** OQ-S16 / B-14: one budget from the tap, covering the code download AND the capture. */
/*
 * Was 2000. Raised 2026-12-14: a desktop timed out at 2.4 s on the dashboard
 * (console: reason "timeout", touch false). The budget covers the code
 * download on the first tap AND drawing the whole page, which has grown.
 */
export const ISSUE_REPORT_TAP_BUDGET_MS = 4000;

/**
 * A phone or tablet gets longer (2026-12-13): iPhone Safari turns the page
 * into a picture far slower than a desktop, and redraws it once per image on
 * the page, so 2 seconds dropped the picture on every phone.
 */
export const ISSUE_REPORT_TOUCH_TAP_BUDGET_MS = 5000;

/** The budget for this device: longer on a touch screen. */
export function issueReportTapBudgetMs(): number {
  if (typeof window === 'undefined') return ISSUE_REPORT_TAP_BUDGET_MS;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const touch = (window.navigator?.maxTouchPoints ?? 0) > 0;
  return coarse || touch ? ISSUE_REPORT_TOUCH_TAP_BUDGET_MS : ISSUE_REPORT_TAP_BUDGET_MS;
}

export type IssueReportCaptureModuleType = typeof IssueReportCaptureModule;

/** Load the capture module (and the library) on demand. */
export function loadIssueReportCapture(): Promise<IssueReportCaptureModuleType> {
  return import('@/lib/business-os/issue-reports/capture/issueReportCapture');
}

/**
 * SA code review 5: load the capture code and take the picture, raced against
 * ONE timer started at the tap, so a slow or stalled chunk download can never
 * hold the drawer closed. Past the budget: `{ ok: false, reason: 'timeout' }`
 * and a late picture is dropped. Never throws.
 */
export async function captureWithinTapBudget(
  hide: boolean,
  load: () => Promise<Pick<IssueReportCaptureModuleType, 'captureIssueReportScreenshot'>> = loadIssueReportCapture,
  budgetMs: number = issueReportTapBudgetMs(),
): Promise<IssueReportCaptureResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<IssueReportCaptureResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), budgetMs);
  });
  const work = (async (): Promise<IssueReportCaptureResult> => {
    try {
      const capturer = await load();
      return await capturer.captureIssueReportScreenshot(hide);
    } catch {
      return { ok: false, reason: 'failed' };
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
