// lib/business-os/issue-reports/issueReportRecorder.ts
//
// Business OS "Report an issue", M2 slice 2.2: recent app errors and failed
// requests, kept in memory for the form (user side workplan
// BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-11, SA RC-3; requirement
// §4.1, §4.2, OQ-S4, SR-18; approved new pattern §14 E).
//
// Installed ONCE per page by IssueReportRecorderMount (the Business OS layout,
// only when M2 is open for the account). What it does:
//
//   - wraps `window.fetch`. The wrapper calls the original and RETURNS THE
//     ORIGINAL PROMISE, untouched, so the caller gets the same Response object
//     and the same rejection. Nothing is awaited on the caller's path (SR-18).
//     The recorder watches on a side branch, `p.then(ok, fail).catch(noop)`,
//     that NEVER rethrows, so a failed request creates no unhandled rejection
//     of its own (SA RC-3);
//   - records a response only when its status is 400 or more, and a rejection
//     only when it is not an AbortError (the router aborts its own fetches all
//     the time, SA RC-3 a);
//   - for our own origin records method, path pattern (ids replaced, no query
//     string), status and the `x-correlation-id` response header only when the
//     response already carries one. For another origin: method, status and
//     "other origin", never its path (SA RC-3 b). A `Request` input gives its
//     `.url` and `.method` only, never its body (SA RC-3 c). No other header
//     and no body is ever read (§4.2);
//   - listens to `error` and `unhandledrejection`: error type, redacted
//     message, at most two stack frames from our own origin (path only).
//
// Ring buffers of at most ISSUE_REPORT_BUFFER_MAX entries each, in memory only;
// entries older than 15 minutes are dropped when read. Nothing is written to
// storage and nothing leaves the browser until the user presses Send.
//
// Client-safe: no server import. No backslash appears in this file (lib/ is
// scanned by Tailwind), so the line break is built with String.fromCharCode.

import {
  ISSUE_REPORT_BUFFER_MAX,
  ISSUE_REPORT_BUFFER_WINDOW_MS,
  ISSUE_REPORT_CONTEXT_CAPS,
  type IssueReportErrorEntry,
  type IssueReportRequestEntry,
} from '@/lib/business-os/issue-reports/issueReportContext';
import { normaliseIssueReportPath, redactIssueReportText } from '@/lib/business-os/issue-reports/issueReportRedact';

const NEWLINE = String.fromCharCode(10);
const CORRELATION_HEADER = 'x-correlation-id';

/** The browser surface the recorder needs. Injectable so tests use a fake window. */
export interface IssueReportRecorderWindow {
  fetch: typeof fetch;
  location: { origin: string; href: string };
  addEventListener(type: 'error' | 'unhandledrejection', listener: (event: unknown) => void): void;
}

interface State {
  installed: boolean;
  errors: IssueReportErrorEntry[];
  requests: IssueReportRequestEntry[];
  now: () => number;
}

const state: State = { installed: false, errors: [], requests: [], now: () => Date.now() };

function push<T>(buffer: T[], entry: T): void {
  buffer.push(entry);
  while (buffer.length > ISSUE_REPORT_BUFFER_MAX) buffer.shift();
}

function isoNow(): string {
  return new Date(state.now()).toISOString();
}

function noop(): void {
  // The side branch swallows its own failures on purpose (SA RC-3).
}

/** Method and URL of a fetch call, read without touching any body. */
function describeCall(input: unknown, init: unknown): { method: string; url: string } {
  let url = '';
  let method = '';
  if (typeof input === 'string') url = input;
  else if (input && typeof input === 'object' && 'href' in input && typeof (input as URL).href === 'string') url = (input as URL).href;
  else if (input && typeof input === 'object' && 'url' in input && typeof (input as Request).url === 'string') {
    url = (input as Request).url;
    method = typeof (input as Request).method === 'string' ? (input as Request).method : '';
  }
  const initMethod = init && typeof init === 'object' && typeof (init as RequestInit).method === 'string' ? (init as RequestInit).method : '';
  return { method: (initMethod || method || 'GET').toUpperCase(), url };
}

function locate(url: string, win: IssueReportRecorderWindow): { otherOrigin: boolean; path: string | null } {
  try {
    const parsed = new URL(url, win.location.href);
    if (parsed.origin !== win.location.origin) return { otherOrigin: true, path: null };
    return { otherOrigin: false, path: normaliseIssueReportPath(parsed.pathname, ISSUE_REPORT_CONTEXT_CAPS.path) };
  } catch {
    return { otherOrigin: true, path: null };
  }
}

function isAbort(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError';
}

/** Up to two frames of our own code, as paths (no origin, no query string). */
function ownFrames(stack: unknown, origin: string): string[] | undefined {
  if (typeof stack !== 'string' || !origin) return undefined;
  const frames: string[] = [];
  for (const line of stack.split(NEWLINE)) {
    const at = line.indexOf(origin);
    if (at < 0) continue;
    let rest = line.slice(at + origin.length);
    const close = rest.indexOf(')');
    if (close >= 0) rest = rest.slice(0, close);
    frames.push(normaliseIssueReportPath(rest.trim(), ISSUE_REPORT_CONTEXT_CAPS.errorFrame));
    if (frames.length >= ISSUE_REPORT_CONTEXT_CAPS.errorFrames) break;
  }
  return frames.length > 0 ? frames : undefined;
}

function recordError(type: unknown, message: unknown, stack: unknown, origin: string): void {
  const frames = ownFrames(stack, origin);
  push(state.errors, {
    type: redactIssueReportText(typeof type === 'string' && type ? type : 'Error', ISSUE_REPORT_CONTEXT_CAPS.errorType),
    message: redactIssueReportText(message, ISSUE_REPORT_CONTEXT_CAPS.errorMessage),
    ...(frames ? { frames } : {}),
    at: isoNow(),
  });
}

/**
 * Install once. A second call (another mount, a StrictMode double mount, a
 * navigation) does nothing. Returns true when this call installed it.
 */
export function installIssueReportRecorder(win: IssueReportRecorderWindow): boolean {
  if (state.installed) return false;
  state.installed = true;

  const original = win.fetch;
  // Always called with the window as `this`: a native fetch called on any
  // other receiver throws "Illegal invocation".
  const wrapped = function issueReportObservedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const promise = original.call(win, input, init);
    try {
      const call = describeCall(input, init);
      const where = locate(call.url, win);
      promise.then(
        (response) => {
          if (!response || typeof response.status !== 'number' || response.status < 400) return;
          let correlationId: string | null = null;
          if (!where.otherOrigin) {
            const header = response.headers && typeof response.headers.get === 'function' ? response.headers.get(CORRELATION_HEADER) : null;
            correlationId = header ? header.slice(0, ISSUE_REPORT_CONTEXT_CAPS.correlationId) : null;
          }
          push(state.requests, {
            method: call.method.slice(0, ISSUE_REPORT_CONTEXT_CAPS.method),
            path: where.path,
            otherOrigin: where.otherOrigin,
            status: response.status,
            correlationId,
            at: isoNow(),
          });
        },
        (error: unknown) => {
          if (isAbort(error)) return;
          push(state.requests, {
            method: call.method.slice(0, ISSUE_REPORT_CONTEXT_CAPS.method),
            path: where.path,
            otherOrigin: where.otherOrigin,
            status: null,
            correlationId: null,
            at: isoNow(),
          });
        },
      ).catch(noop);
    } catch {
      // Describing the call must never affect it.
    }
    return promise;
  };
  win.fetch = wrapped as typeof fetch;

  win.addEventListener('error', (event: unknown) => {
    const e = (event ?? {}) as { message?: unknown; error?: { name?: unknown; message?: unknown; stack?: unknown } };
    recordError(e.error?.name, e.error?.message ?? e.message, e.error?.stack, win.location.origin);
  });
  win.addEventListener('unhandledrejection', (event: unknown) => {
    const reason = (event as { reason?: unknown } | null)?.reason;
    if (isAbort(reason)) return;
    if (reason && typeof reason === 'object') {
      const r = reason as { name?: unknown; message?: unknown; stack?: unknown };
      recordError(r.name, r.message, r.stack, win.location.origin);
    } else {
      recordError('UnhandledRejection', typeof reason === 'string' ? reason : '', undefined, win.location.origin);
    }
  });
  return true;
}

/** What the form reads: copies of the entries of the last 15 minutes, oldest first. */
export function readIssueReportRecorder(): { errors: IssueReportErrorEntry[]; failedRequests: IssueReportRequestEntry[] } {
  const cutoff = state.now() - ISSUE_REPORT_BUFFER_WINDOW_MS;
  const recent = <T extends { at: string }>(buffer: T[]) =>
    buffer.filter((entry) => {
      const at = Date.parse(entry.at);
      return Number.isFinite(at) && at >= cutoff;
    }).map((entry) => ({ ...entry }));
  return { errors: recent(state.errors), failedRequests: recent(state.requests) };
}

export function isIssueReportRecorderInstalled(): boolean {
  return state.installed;
}

/** Tests only: a fresh page, and an injectable clock. */
export function resetIssueReportRecorderForTests(now: () => number = () => Date.now()): void {
  state.installed = false;
  state.errors = [];
  state.requests = [];
  state.now = now;
}
