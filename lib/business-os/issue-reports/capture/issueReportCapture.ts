// lib/business-os/issue-reports/capture/issueReportCapture.ts
//
// Business OS "Report an issue": take ONE still picture of the visible page,
// in the browser (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md
// G.2, G.3, B-9 to B-15; SA Phase E ruling conditions 1 to 6, RC-6, RC-7;
// requirement SG-1, SG-2, SG-7, SG-15, SG-16, OQ-S16).
//
// THE ONLY MODULE THAT IMPORTS `modern-screenshot` (SA condition 2), and it is
// itself reached only through `import()` from a click handler (the header's
// Report an issue button, and the drawer's "Take it again" and hiding toggle),
// so neither it nor the library is in any page's first load or in the drawer's
// chunk (RC-6). `__tests__/issueReportCapture.guard.test.ts` pins both.
//
// ONE fetch config, here, not scattered (SA condition 3, RC-7):
//   - `fetchFn` answers EVERY image URL with an empty-pixel data URL, so no
//     image is ever requested, ours or another origin's;
//   - `font: false`: no font is fetched or embedded (the picture uses the
//     browser's own fonts; text is boxed anyway with hiding on);
//   - no worker (`workerUrl: null`, `workerNumber: 0`): no extra script request;
//   - never `bypassingCache`.
// Cross-origin frames are emptied by the transform and could not load inside
// the drawn SVG picture in any case.
//
// The hiding runs ONLY through the clone hooks (SA condition 4): `filter` and
// `onCloneNode`, see issueReportCloneTransform.ts.
//
// Our own 2-second timeout around the call (SA condition 5, OQ-S16): when it
// passes, the result is "timeout" and a late picture is dropped, never shown.
//
// CSP NOTE (SA condition 6): no CSP is set on Business OS pages today. If one
// is added, it must allow `img-src blob: data:` for the preview.
//
// The picture lives in memory only (SG-2): a canvas handed back to the caller.
// Nothing is written to storage and nothing leaves the browser here.

import { domToCanvas } from 'modern-screenshot';
import { BUSINESS_OS_SCROLL_ID } from '@/lib/business-os/pageContainer';
import {
  ISSUE_REPORT_EMPTY_PIXEL,
  keepInIssueReportPicture,
  transformIssueReportClone,
} from '@/lib/business-os/issue-reports/capture/issueReportCloneTransform';

/** OQ-S16: the wall-clock budget from the tap. */
export const ISSUE_REPORT_CAPTURE_BUDGET_MS = 2000;

/** The library's own per-resource wait (SA code review 1 c). */
export const ISSUE_REPORT_LIBRARY_TIMEOUT_MS = 300;

export type IssueReportCaptureResult =
  | { ok: true; canvas: HTMLCanvasElement }
  | { ok: false; reason: 'timeout' | 'failed' };

/** What the capture reads from the live page, injectable for tests. */
export interface IssueReportCaptureEnvironment {
  origin: string;
  viewportWidth: number;
  viewportHeight: number;
  scroller?: { id: string; top: number; left: number };
  backgroundColor?: string | null;
}

/**
 * The one options object passed to the library (SA condition 3). Exported so
 * a unit test can assert it: fetchFn answers without calling fetch, no font,
 * no worker, no cache busting, scale 1, the visible viewport only.
 */
export function issueReportCaptureOptions(env: IssueReportCaptureEnvironment, hide: boolean) {
  return {
    scale: 1,
    width: env.viewportWidth,
    height: env.viewportHeight,
    backgroundColor: env.backgroundColor ?? null,
    filter: (node: Node) => keepInIssueReportPicture(node),
    onCloneNode: (clone: Node) => {
      transformIssueReportClone(clone, { hide, origin: env.origin, scroller: env.scroller });
    },
    fetchFn: async (_url: string): Promise<string> => ISSUE_REPORT_EMPTY_PIXEL,
    fetch: { bypassingCache: false, placeholderImage: ISSUE_REPORT_EMPTY_PIXEL },
    font: false as const,
    workerUrl: null,
    workerNumber: 0,
    // SA code review 1(c): the library waits this long for every unloaded
    // image in the page. Well under our 2-second budget, so one stalled image
    // cannot make every capture time out.
    timeout: ISSUE_REPORT_LIBRARY_TIMEOUT_MS,
  };
}

/** The live page's facts for one capture. */
export function currentIssueReportCaptureEnvironment(): IssueReportCaptureEnvironment {
  const scroller = document.getElementById(BUSINESS_OS_SCROLL_ID);
  return {
    origin: window.location.origin,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    scroller: scroller ? { id: BUSINESS_OS_SCROLL_ID, top: scroller.scrollTop, left: scroller.scrollLeft } : undefined,
    backgroundColor: window.getComputedStyle(document.body).backgroundColor || null,
  };
}

/** Wait one animation frame, so an overlay just shown has painted (and is then filtered out). */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });
}

/**
 * Take one picture of the visible page. `hide` is "Hide my details". Never
 * throws: a failure or the budget passing is `{ ok: false }` (SG-15).
 */
export async function captureIssueReportScreenshot(
  hide: boolean,
  deps: {
    draw?: (node: Node, options: ReturnType<typeof issueReportCaptureOptions>) => Promise<HTMLCanvasElement>;
    env?: IssueReportCaptureEnvironment;
    budgetMs?: number;
  } = {},
): Promise<IssueReportCaptureResult> {
  const budget = deps.budgetMs ?? ISSUE_REPORT_CAPTURE_BUDGET_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<IssueReportCaptureResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), budget);
  });
  const work = (async (): Promise<IssueReportCaptureResult> => {
    try {
      await nextFrame();
      const env = deps.env ?? currentIssueReportCaptureEnvironment();
      const draw = deps.draw ?? ((node, options) => domToCanvas(node, options));
      const canvas = await draw(document.body, issueReportCaptureOptions(env, hide));
      // An empty canvas is a failed capture, not a picture: drawing it later
      // throws InvalidStateError in drawImage (seen on localhost 2026-12-11).
      if (!canvas || !canvas.width || !canvas.height) return { ok: false, reason: 'failed' };
      return { ok: true, canvas };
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
