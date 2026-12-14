/**
 * @jest-environment jsdom
 *
 * The capture wrapper and its ONE library config (user side workplan G.2;
 * SA Phase E ruling conditions 3 to 5, RC-7, OQ-S16). The library is mocked:
 * this proves what we pass to it and how its answer is read, not its pixels
 * (those are QA's, on the fixture page).
 */

const mockDomToCanvas = jest.fn();
jest.mock('modern-screenshot', () => ({ domToCanvas: (...a: unknown[]) => mockDomToCanvas(...a) }));

import {
  ISSUE_REPORT_LIBRARY_TIMEOUT_MS,
  captureIssueReportScreenshot,
  issueReportCaptureOptions,
} from '../issueReportCapture';
import {
  captureWithinTapBudget,
  issueReportTapBudgetMs,
  ISSUE_REPORT_TAP_BUDGET_MS,
  ISSUE_REPORT_TOUCH_TAP_BUDGET_MS,
} from '../issueReportCaptureLoader';
import { ISSUE_REPORT_EMPTY_PIXEL } from '../issueReportCloneTransform';

const ENV = { origin: 'https://app.example.com', viewportWidth: 1440, viewportHeight: 900, backgroundColor: 'rgb(255, 255, 255)' };

describe('the library config (SA condition 3)', () => {
  it('fetchFn answers every image URL, ours and another origin, without calling fetch', async () => {
    const fetchSpy = jest.fn();
    (globalThis as unknown as { fetch: unknown }).fetch = fetchSpy;
    const options = issueReportCaptureOptions(ENV, true);
    await expect(options.fetchFn('https://cdn.example.net/avatar.png')).resolves.toBe(ISSUE_REPORT_EMPTY_PIXEL);
    await expect(options.fetchFn('https://app.example.com/logo.png')).resolves.toBe(ISSUE_REPORT_EMPTY_PIXEL);
    await expect(options.fetchFn('/_next/image?url=x')).resolves.toBe(ISSUE_REPORT_EMPTY_PIXEL);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('no font fetching, no worker, no cache busting, scale 1, the visible viewport only, a short library wait', () => {
    const options = issueReportCaptureOptions(ENV, true);
    expect(options.font).toBe(false);
    expect(options.workerUrl).toBeNull();
    expect(options.workerNumber).toBe(0);
    expect(options.fetch.bypassingCache).toBe(false);
    expect(options.fetch.placeholderImage).toBe(ISSUE_REPORT_EMPTY_PIXEL);
    expect(options.scale).toBe(1);
    expect([options.width, options.height]).toEqual([1440, 900]);
    // 2026-12-13: the library's wait also covers the final whole-page picture,
    // which a phone needs well over 300 ms to decode; it stays inside the
    // phone budget, which still bounds the whole run.
    expect(options.timeout).toBe(ISSUE_REPORT_LIBRARY_TIMEOUT_MS);
    expect(options.timeout).toBeLessThan(ISSUE_REPORT_TOUCH_TAP_BUDGET_MS);
  });

  it('the hiding runs through the clone hooks only (SA condition 4)', () => {
    const options = issueReportCaptureOptions(ENV, true);
    const root = document.createElement('div');
    root.innerHTML = '<p id="p">Maya Rosen</p><input id="i" value="secret">';
    options.onCloneNode(root);
    expect(root.textContent).not.toContain('Maya');
    expect((root.querySelector('#i') as HTMLInputElement).value).toBe('');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    expect(options.filter(dialog)).toBe(false);
    expect(options.filter(document.createElement('main'))).toBe(true);
    expect(Object.keys(options).sort()).toEqual(
      ['backgroundColor', 'fetch', 'fetchFn', 'filter', 'font', 'height', 'onCloneNode', 'scale', 'timeout', 'width', 'workerNumber', 'workerUrl'].sort(),
    );
  });

  it('hiding off: the clone hook keeps page text and still blanks inputs', () => {
    const options = issueReportCaptureOptions(ENV, false);
    const root = document.createElement('div');
    root.innerHTML = '<p>Maya Rosen</p><input id="i" value="secret">';
    options.onCloneNode(root);
    expect(root.textContent).toContain('Maya Rosen');
    expect((root.querySelector('#i') as HTMLInputElement).value).toBe('');
  });
});

describe('captureIssueReportScreenshot', () => {
  const canvas = document.createElement('canvas');

  it('draws the body once with the config and returns the canvas', async () => {
    const draw = jest.fn().mockResolvedValue(canvas);
    await expect(captureIssueReportScreenshot(true, { draw, env: ENV })).resolves.toEqual({ ok: true, canvas });
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls[0][0]).toBe(document.body);
  });

  it('the real library is the default drawer', async () => {
    mockDomToCanvas.mockResolvedValue(canvas);
    await expect(captureIssueReportScreenshot(true, { env: ENV })).resolves.toEqual({ ok: true, canvas });
    expect(mockDomToCanvas).toHaveBeenCalledTimes(1);
  });

  it('StrictMode fix (a): a 0 x 0 canvas is a failed capture, never a picture', async () => {
    const empty = document.createElement('canvas');
    empty.width = 0;
    empty.height = 0;
    await expect(captureIssueReportScreenshot(true, { draw: jest.fn().mockResolvedValue(empty), env: ENV })).resolves.toEqual({ ok: false, reason: 'failed' });
  });

  it('a failure is { ok: false, failed }, never a throw (SG-15)', async () => {
    const draw = jest.fn().mockRejectedValue(new Error('oklch'));
    await expect(captureIssueReportScreenshot(true, { draw, env: ENV })).resolves.toEqual({ ok: false, reason: 'failed' });
  });

  it('past the budget it is { ok: false, timeout } and the late picture is dropped (OQ-S16)', async () => {
    let finish: (value: HTMLCanvasElement) => void = () => undefined;
    const draw = jest.fn(() => new Promise<HTMLCanvasElement>((resolve) => { finish = resolve; }));
    const result = captureIssueReportScreenshot(true, { draw, env: ENV, budgetMs: 20 });
    await expect(result).resolves.toEqual({ ok: false, reason: 'timeout' });
    finish(canvas);
  });
});

describe('captureWithinTapBudget (SA code review 5: one budget from the tap)', () => {
  it('a code download that never settles: timeout, and the drawer can open', async () => {
    const load = () => new Promise<never>(() => undefined);
    await expect(captureWithinTapBudget(true, load, 20)).resolves.toEqual({ ok: false, reason: 'timeout' });
  });

  it('download and capture both count against the one budget', async () => {
    let finish: (value: never) => void = () => undefined;
    const load = async () => ({ captureIssueReportScreenshot: () => new Promise<never>((resolve) => { finish = resolve; }) });
    await expect(captureWithinTapBudget(true, load, 20)).resolves.toEqual({ ok: false, reason: 'timeout' });
    finish(undefined as never);
  });

  it('a failed download: failed, never a throw', async () => {
    await expect(captureWithinTapBudget(true, () => Promise.reject(new Error('chunk')), 1000)).resolves.toEqual({ ok: false, reason: 'failed' });
  });

  it('in time: the capture result as is, with the hiding asked for', async () => {
    const canvas = document.createElement('canvas');
    const capture = jest.fn().mockResolvedValue({ ok: true, canvas });
    await expect(captureWithinTapBudget(false, async () => ({ captureIssueReportScreenshot: capture }), 1000)).resolves.toEqual({ ok: true, canvas });
    expect(capture).toHaveBeenCalledWith(false);
  });
});

describe('the time budget per device (2026-12-13, phones dropped the picture at 2 s)', () => {
  const original = Object.getOwnPropertyDescriptor(window.navigator, 'maxTouchPoints');
  afterEach(() => {
    if (original) Object.defineProperty(window.navigator, 'maxTouchPoints', original);
    else delete (window.navigator as unknown as Record<string, unknown>).maxTouchPoints;
  });

  it('a desktop keeps 2 s', () => {
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 0, configurable: true });
    expect(issueReportTapBudgetMs()).toBe(ISSUE_REPORT_TAP_BUDGET_MS);
  });

  it('a touch screen gets 5 s', () => {
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
    expect(issueReportTapBudgetMs()).toBe(ISSUE_REPORT_TOUCH_TAP_BUDGET_MS);
    expect(ISSUE_REPORT_TOUCH_TAP_BUDGET_MS).toBeGreaterThan(ISSUE_REPORT_TAP_BUDGET_MS);
  });
});
