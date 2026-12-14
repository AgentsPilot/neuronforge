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
import { clientLogger } from '@/lib/logger';
import { en } from '@/lib/business-os/translations/en';
import { es } from '@/lib/business-os/translations/es';
import { he } from '@/lib/business-os/translations/he';

/*
 * The app's own wording, for "hide only the owner's data" (2026-12-14). Every
 * translation value that has no {placeholder} (a value with one carries the
 * owner's data once filled in, so it never matches and stays boxed). Built on
 * the first capture, not at import. Already in the page bundle through
 * LanguageContext, so no extra download.
 */
let appStrings: Set<string> | null = null;
const squash = (value: string) => value.replace(/ +/g, ' ').trim();
export function isIssueReportAppText(text: string): boolean {
  if (!appStrings) {
    appStrings = new Set();
    for (const dict of [en, es, he] as Record<string, unknown>[]) {
      for (const value of Object.values(dict)) {
        if (typeof value === 'string' && value.trim() && !value.includes('{')) appStrings.add(squash(value));
      }
    }
  }
  return appStrings.has(squash(text));
}

/*
 * Sentences with a {placeholder} (2026-12-14: "hide only what comes from the
 * database"). "{n} אנשים פנו אליך" filled in reads "7 אנשים פנו אליך": the
 * fixed words are the app's, the 7 is the owner's. A text run that matches a
 * template keeps its fixed words and hides only what filled the gaps.
 * Matched by plain string search, no regex (lib/ holds no backslash).
 */
type Template = string[]; // literal parts; a gap sits between each pair
let templates: Template[] | null = null;

function splitTemplate(value: string): Template {
  const parts: string[] = [];
  let rest = value;
  for (;;) {
    const open = rest.indexOf('{');
    const close = open < 0 ? -1 : rest.indexOf('}', open);
    if (open < 0 || close < 0) {
      parts.push(rest);
      return parts;
    }
    parts.push(rest.slice(0, open));
    rest = rest.slice(close + 1);
  }
}

function matchTemplate(text: string, parts: Template): { show: boolean; text: string }[] | null {
  if (!text.startsWith(parts[0])) return null;
  const out: { show: boolean; text: string }[] = [];
  if (parts[0]) out.push({ show: true, text: parts[0] });
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    const literal = parts[i];
    const last = i === parts.length - 1;
    let found: number;
    if (last) {
      found = literal ? text.length - literal.length : text.length;
      if (found < at || !text.endsWith(literal)) return null;
    } else {
      found = literal ? text.indexOf(literal, at + 1) : -1;
      if (found < 0) return null;
    }
    if (found <= at) return null; // a gap the owner's data filled is never empty
    out.push({ show: false, text: text.slice(at, found) });
    if (literal) out.push({ show: true, text: literal });
    at = found + literal.length;
  }
  return at === text.length ? out : null;
}

/** The text split into the app's words (shown) and what filled its gaps (hidden), or null. */
export function issueReportAppTemplateParts(text: string): { show: boolean; text: string }[] | null {
  if (!templates) {
    templates = [];
    for (const dict of [en, es, he] as Record<string, unknown>[]) {
      for (const value of Object.values(dict)) {
        if (typeof value !== 'string' || !value.includes('{')) continue;
        const parts = splitTemplate(squash(value));
        // A template that is almost all gap ("{a} · {b}") says nothing.
        if (parts.join('').replace(/[ ·,.:()-]/g, '').length < 2) continue;
        templates.push(parts);
      }
    }
    // Longest fixed wording first, so the most specific template wins.
    templates.sort((a, b) => b.join('').length - a.join('').length);
  }
  const value = squash(text);
  // The same text (a status, a date line) repeats down a page: match it once.
  if (templateMatches.has(value)) return templateMatches.get(value) ?? null;
  let found: { show: boolean; text: string }[] | null = null;
  for (const parts of templates) {
    found = matchTemplate(value, parts);
    if (found) break;
  }
  if (templateMatches.size > 2000) templateMatches.clear();
  templateMatches.set(value, found);
  return found;
}
const templateMatches = new Map<string, { show: boolean; text: string }[] | null>();
import { BUSINESS_OS_SCROLL_ID } from '@/lib/business-os/pageContainer';
import { issueReportTapBudgetMs } from '@/lib/business-os/issue-reports/capture/issueReportCaptureLoader';
import {
  ISSUE_REPORT_EMPTY_PIXEL,
  issueReportMaskColourFor,
  keepInIssueReportPicture,
  transformIssueReportClone,
} from '@/lib/business-os/issue-reports/capture/issueReportCloneTransform';

/** OQ-S16: the wall-clock budget from the tap on a desktop (a phone gets issueReportTapBudgetMs()). */
export const ISSUE_REPORT_CAPTURE_BUDGET_MS = 4000;

/**
 * The library's own wait for an image to load (SA code review 1 c).
 * Was 300 ms. The library also applies it to the FINAL picture of the whole
 * page, and a phone needs longer than 300 ms to decode that, so it drew a
 * blank. Images on the page cannot stall it: `fetchFn` swaps every one for an
 * empty pixel. Our own budget (2 s, 5 s on a phone) still bounds the whole run.
 */
export const ISSUE_REPORT_LIBRARY_TIMEOUT_MS = 4000;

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
    // Off-screen cards are never in the picture, so they are not copied:
    // the work stays the size of the screen, not of the page (a long live
    // dashboard ran past the budget some of the time, 2026-12-14).
    filter: (node: Node) =>
      keepInIssueReportPicture(node) && !isOffIssueReportScreen(node, env.viewportWidth, env.viewportHeight),
    onCloneNode: (clone: Node) => {
      transformIssueReportClone(clone, {
        hide,
        origin: env.origin,
        scroller: env.scroller,
        // The mask's shade follows the page, so dark mode is not bright slabs.
        colour: issueReportMaskColourFor(env.backgroundColor),
        // Hide only the owner's data: the app's own words stay readable.
        isAppText: isIssueReportAppText,
        appTemplateParts: issueReportAppTemplateParts,
      });
    },
    fetchFn: async (_url: string): Promise<string> => ISSUE_REPORT_EMPTY_PIXEL,
    fetch: { bypassingCache: false, placeholderImage: ISSUE_REPORT_EMPTY_PIXEL },
    font: false as const,
    workerUrl: null,
    workerNumber: 0,
    // SA code review 1(c): the library waits this long for an image to load,
    // the final whole-page picture included (see the constant above).
    timeout: ISSUE_REPORT_LIBRARY_TIMEOUT_MS,
  };
}

/**
 * True for an element that starts below the visible screen.
 *
 * BELOW ONLY. Content above the screen or beside it stays: removing it would
 * move what follows in the copy, and the scroll position the clone transform
 * restores would then land on the wrong part of the page (or, in Hebrew,
 * the row would start from the other side). Nothing below the fold can move
 * what is above it. A box with no size is kept: an empty wrapper can still
 * hold visible children (a fixed bar, a popover).
 */
export function isOffIssueReportScreen(node: Node, _width: number, height: number): boolean {
  if (node.nodeType !== 1) return false;
  const element = node as Element;
  if (typeof element.getBoundingClientRect !== 'function') return false;
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  return box.top > height;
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
  const budget = deps.budgetMs ?? issueReportTapBudgetMs();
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
    } catch (err) {
      // The library's own error, which "failed" alone used to swallow.
      clientLogger.warn({ err }, 'Report an issue: the page picture threw');
      return { ok: false, reason: 'failed' };
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
