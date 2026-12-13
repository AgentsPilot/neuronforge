/**
 * @jest-environment jsdom
 *
 * The "Report an issue" drawer as an owner uses it (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md §7 "Form and drawer";
 * mockup parity §5a; requirement slices 1.5 and 2.3). Rendered with the REAL
 * dictionaries in en and he, so the words asserted are the words shown.
 *
 * `fetch` is a jest stub: opening must make no request; Send makes one.
 */

import '@testing-library/jest-dom';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// jsdom has no PointerEvent, so fireEvent.pointer* would carry no clientX or
// clientY. A MouseEvent-based stand-in gives the coordinates the drawing reads.
if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
  class PointerEventStandIn extends MouseEvent {
    pointerId: number;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
    }
  }
  Object.assign(window, { PointerEvent: PointerEventStandIn });
}

type Lang = 'en' | 'he' | 'es';
const mockLang: { language: Lang } = { language: 'en' };

jest.mock('@/lib/business-os/LanguageContext', () => {
  const { translations } = jest.requireActual('@/lib/business-os/LanguageContext');
  return {
    useLanguage: () => ({
      language: mockLang.language,
      isRTL: mockLang.language === 'he',
      t: (key: string, vars?: Record<string, string | number>) => {
        let text: string = translations[mockLang.language][key] || key;
        for (const [name, value] of Object.entries(vars ?? {})) text = text.split(`{${name}}`).join(String(value));
        return text;
      },
    }),
  };
});
jest.mock('@/lib/logger', () => {
  const logger: Record<string, unknown> = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  logger.child = () => logger;
  return { createLogger: () => logger, clientLogger: logger };
});
jest.mock('@/lib/supabaseClient', () => ({ supabase: {} }));

// The screenshot seams (G, H): the capture loader, the composer and the upload.
const mockCapture = jest.fn();
jest.mock('@/lib/business-os/issue-reports/capture/issueReportCaptureLoader', () => ({
  captureWithinTapBudget: (...a: unknown[]) => mockCapture(...a),
}));
const mockCompose = jest.fn();
const mockJpeg = jest.fn();
jest.mock('@/lib/business-os/issue-reports/capture/issueReportCompose', () => ({
  composeIssueReportPicture: (...a: unknown[]) => mockCompose(...a),
  issueReportJpeg: (...a: unknown[]) => mockJpeg(...a),
}));
const mockUploadShot = jest.fn();

/**
 * QA S-1: the composed picture must be a REAL canvas. The repo depends on the
 * `canvas` package, so jsdom gives a working 2D context and the preview's
 * drawImage refuses a plain object ("Image or Canvas expected").
 */
function composedCanvas(width: number, height: number, tags: Record<string, unknown> = {}): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return Object.assign(canvas, tags);
}
jest.mock('@/lib/business-os/issue-reports/issueReportScreenshotUpload', () => ({
  postIssueReportScreenshot: (...a: unknown[]) => mockUploadShot(...a),
}));

import { IssueReportDrawer } from '@/components/business-os/issue-report/IssueReportDrawer';
import type { IssueReportingAccess } from '@/lib/business-os/issue-reports/issueReportAccessView';

const { translations } = jest.requireActual('@/lib/business-os/LanguageContext') as {
  translations: Record<Lang, Record<string, string>>;
};
const t = (key: string, vars: Record<string, string | number> = {}) => {
  let text = translations[mockLang.language][key];
  for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value));
  return text;
};

const ACCESS: IssueReportingAccess = { enabled: true, contextEnabled: true, screenshotEnabled: false, canEmailCopy: true, accountIdShort: '3f9c…a12e' };
const fetchMock = jest.fn();

function answer(status: number, body: unknown) {
  return { status, json: async () => body } as unknown as Response;
}

function open(access: IssueReportingAccess = ACCESS) {
  const onClose = jest.fn();
  render(<IssueReportDrawer isOpen onClose={onClose} access={access} />);
  return { onClose };
}

const textarea = () => screen.getByLabelText(t('issueReport.message.label'));
const sendButton = () => screen.getByRole('button', { name: t('issueReport.send') });

beforeEach(() => {
  mockLang.language = 'en';
  fetchMock.mockReset();
  (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
  window.history.pushState({}, '', '/business-os/crm/contacts/3f9c1111-2222-4333-8444-55555555a12e?tab=x');
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('opening', () => {
  it('makes NO request, shows the title, the chips, the text and the collapsed details', () => {
    open();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(t('issueReport.title'))).toBeInTheDocument();
    for (const key of ['bug', 'support', 'feature']) {
      expect(screen.getByRole('button', { name: t(`issueReport.chips.${key}`) })).toHaveAttribute('aria-pressed', 'false');
    }
    expect(screen.getByRole('button', { name: new RegExp(t('issueReport.details.heading', { n: 9 }).replace(/[()]/g, '.')) })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(t('issueReport.footer.email'))).toBeInTheDocument();
  });

  it('opens on the right in English and on the left in Hebrew (G-9)', () => {
    open();
    expect(screen.getByTestId('issue-report-drawer')).toHaveAttribute('data-side', 'right');
  });

  it('Hebrew: left side, right-to-left', () => {
    mockLang.language = 'he';
    open();
    const drawer = screen.getByTestId('issue-report-drawer');
    expect(drawer).toHaveAttribute('data-side', 'left');
    expect(drawer).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText(t('issueReport.title'))).toBeInTheDocument();
  });
});

describe('the form', () => {
  it('a chip toggles with aria-pressed, and tapping it again clears it', () => {
    open();
    const chip = screen.getByRole('button', { name: t('issueReport.chips.bug') });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  it('the hint counts code points after trimming; Send is disabled until 10', () => {
    open();
    expect(sendButton()).toBeDisabled();
    fireEvent.change(textarea(), { target: { value: '   😀😀😀abc   ' } });
    expect(screen.getByTestId('issue-report-hint')).toHaveTextContent(t('issueReport.message.hintShort', { n: 6 }));
    expect(sendButton()).toBeDisabled();
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    expect(screen.getByTestId('issue-report-hint')).toHaveTextContent(t('issueReport.message.hintOk'));
    expect(sendButton()).toBeEnabled();
  });

  it('details: page with ids replaced, account id shortened, six removable rows; Remove strikes and lowers the count', () => {
    open();
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /9/ }));
    const details = screen.getByTestId('issue-report-details');
    expect(within(details).getByText('/business-os/crm/contacts/:id')).toBeInTheDocument();
    expect(within(details).getByText('3f9c…a12e')).toBeInTheDocument();
    fireEvent.click(within(details).getByRole('button', { name: t('issueReport.details.removeNamed', { item: t('issueReport.details.item.plan') }) }));
    expect(screen.getByTestId('issue-report-detail-plan')).toHaveAttribute('data-removed', 'true');
    expect(within(details).getByRole('button', { name: t('issueReport.details.addBackNamed', { item: t('issueReport.details.item.plan') }) })).toBeInTheDocument();
    expect(within(details).getByText(t('issueReport.details.heading', { n: 8 }))).toBeInTheDocument();
  });

  it('M2 off: only the three always-attached rows; the count is 3', () => {
    open({ ...ACCESS, contextEnabled: false });
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /3/ }));
    expect(screen.queryByTestId('issue-report-detail-plan')).toBeNull();
  });

  it('phone-only account: no email promise in the footer (G-6)', () => {
    open({ ...ACCESS, canEmailCopy: false });
    expect(screen.queryByText(t('issueReport.footer.email'))).toBeNull();
  });
});

describe('sending', () => {
  async function typeAndSend() {
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
  }

  it('success: one POST with a removed item left out, then the reference and the email line', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    open();
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /9/ }));
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.details.removeNamed', { item: t('issueReport.details.item.device') }) }));
    await typeAndSend();
    await waitFor(() => expect(screen.getByTestId('issue-report-success')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.page).toBe('/business-os/crm/contacts/:id');
    expect(body.context).not.toHaveProperty('device');
    expect(body.context.removed).toEqual(['device']);
    expect(screen.getByTestId('issue-report-reference')).toHaveTextContent('R-7K3M9Q2X');
    expect(screen.getByText(t('issueReport.success.emailed'))).toBeInTheDocument();
    expect(screen.getByText(t('issueReport.success.title'))).toHaveFocus();
  });

  it('success for a phone-only account: the keep-this-number line instead (G-6)', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    open({ ...ACCESS, canEmailCopy: false });
    await typeAndSend();
    await waitFor(() => expect(screen.getByText(t('issueReport.success.phoneOnly'))).toBeInTheDocument());
  });

  it.each([
    ['hourly', { window: 'hourly' }, 'issueReport.error.hourly'],
    ['daily', { window: 'daily' }, 'issueReport.error.daily'],
  ])('429 %s: its banner, announced, and the text and chip are kept', async (_name, extra, key) => {
    fetchMock.mockResolvedValue(answer(429, { success: false, code: 'issue_report_rate_limited', retryAfterSeconds: 10, ...extra }));
    open();
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.chips.feature') }));
    await typeAndSend();
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(t(key));
    expect(textarea()).toHaveValue('The total is wrong');
    expect(screen.getByRole('button', { name: t('issueReport.chips.feature') })).toHaveAttribute('aria-pressed', 'true');
  });

  it('a failed store: the red banner and the text kept, and a retry sends again', async () => {
    fetchMock.mockResolvedValueOnce(answer(500, { code: 'issue_report_not_stored' }));
    open();
    await typeAndSend();
    expect(await screen.findByRole('alert')).toHaveTextContent(t('issueReport.error.notStored'));
    fetchMock.mockResolvedValueOnce(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(screen.getByTestId('issue-report-success')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('Done closes the drawer', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    const { onClose } = open();
    await typeAndSend();
    fireEvent.click(await screen.findByRole('button', { name: t('issueReport.success.done') }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('closing (SG-2 spirit, §15.2)', () => {
  it('Escape closes, and nothing is written to local or session storage', () => {
    const { onClose } = open();
    fireEvent.change(textarea(), { target: { value: 'Something private' } });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe('the screenshot (2.4b, 2.4c; mockup M-8 to M-13)', () => {
  const SHOT_ACCESS: IssueReportingAccess = { ...ACCESS, screenshotEnabled: true };
  const hiddenCanvas = { width: 1440, height: 900, id: 'hidden' } as unknown as HTMLCanvasElement;
  const unhiddenCanvas = { width: 1440, height: 900, id: 'unhidden' } as unknown as HTMLCanvasElement;

  function openWithShot(initialShot: unknown = { ok: true, canvas: hiddenCanvas }) {
    const onClose = jest.fn();
    render(<IssueReportDrawer isOpen onClose={onClose} access={SHOT_ACCESS} initialShot={initialShot as never} />);
    return { onClose };
  }

  beforeEach(() => {
    mockCapture.mockReset();
    mockCompose.mockReset();
    mockJpeg.mockReset();
    mockUploadShot.mockReset();
    mockCompose.mockImplementation((base: { id: string }, strokes: unknown[]) => composedCanvas(144, 90, { base: base.id, strokes: strokes.length }));
    mockJpeg.mockResolvedValue(new Blob([new Uint8Array(10)], { type: 'image/jpeg' }));
    mockUploadShot.mockResolvedValue(true);
  });

  it('shows the picture with "Hide my details" ON by default and its on line; the count includes the picture', () => {
    openWithShot();
    expect(screen.getByText(t('issueReport.shot.heading'))).toBeInTheDocument();
    expect(screen.getByRole('img', { name: t('issueReport.shot.alt') })).toBeInTheDocument();
    expect(screen.getByTestId('issue-report-toggle-hide')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('issue-report-hide-line')).toHaveTextContent(t('issueReport.shot.hideOnLine'));
    expect(screen.getByRole('button', { expanded: false, name: /10/ })).toBeInTheDocument();
    expect(mockCompose.mock.calls[0][0]).toBe(hiddenCanvas);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turning hiding off takes the unhidden picture; turning it back on drops it (D-17)', async () => {
    mockCapture.mockResolvedValue({ ok: true, canvas: unhiddenCanvas });
    openWithShot();
    await act(async () => {
      fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    });
    expect(mockCapture).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('issue-report-toggle-hide')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('issue-report-hide-line')).toHaveTextContent(t('issueReport.shot.hideOffLine'));
    expect(mockCompose.mock.calls.at(-1)?.[0]).toBe(unhiddenCanvas);
    fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    expect(mockCompose.mock.calls.at(-1)?.[0]).toBe(hiddenCanvas);
  });

  it('Remove screenshot: the removed line and Take it again; the count drops; Take it again captures with hiding on', async () => {
    mockCapture.mockResolvedValue({ ok: true, canvas: hiddenCanvas });
    openWithShot();
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    expect(screen.getByText(t('issueReport.shot.removed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { expanded: false, name: /9/ })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.retake') }));
    });
    expect(mockCapture).toHaveBeenCalledWith(true);
    expect(screen.getByRole('img', { name: t('issueReport.shot.alt') })).toBeInTheDocument();
  });

  it('a failed first capture: the capture-failed line and Take it again (SG-15); the form still works', () => {
    openWithShot({ ok: false, reason: 'timeout' });
    expect(screen.getByText(t('issueReport.shot.failed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('issueReport.shot.retake') })).toBeInTheDocument();
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    expect(sendButton()).toBeEnabled();
  });

  const RECT = (width: number, height: number) => () => ({ left: 0, top: 0, width, height, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });

  it('Circle the problem (Offir 2026-12-13): the toggle opens the LARGE dialog with the hint; Undo and Clear only with a stroke', () => {
    openWithShot();
    // SA should-fix 2: it opens a dialog, so no aria-pressed; its name says whether marks exist.
    expect(screen.getByTestId('issue-report-toggle-circle')).not.toHaveAttribute('aria-pressed');
    expect(screen.getByTestId('issue-report-toggle-circle')).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.getByTestId('issue-report-toggle-circle')).toHaveAttribute('data-marked', 'false');
    fireEvent.click(screen.getByTestId('issue-report-toggle-circle'));
    const dialog = screen.getByTestId('issue-report-mark-dialog');
    expect(within(dialog).getByText(t('issueReport.shot.drawHint'))).toBeInTheDocument();
    const picture = within(dialog).getByRole('img', { name: t('issueReport.shot.altDrawing') });
    expect((picture as HTMLCanvasElement).style.touchAction).toBe('none');
    expect(within(dialog).queryByRole('button', { name: t('issueReport.shot.undo') })).toBeNull();
    (picture as HTMLCanvasElement).getBoundingClientRect = RECT(1000, 500);
    fireEvent.pointerDown(picture, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(picture, { clientX: 500, clientY: 250, pointerId: 1 });
    fireEvent.pointerUp(picture, { pointerId: 1 });
    expect(within(dialog).getByRole('button', { name: t('issueReport.shot.undo') })).toBeInTheDocument();
    expect(mockCompose.mock.calls.at(-1)?.[1]).toEqual([[{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }]]);
    fireEvent.click(within(dialog).getByRole('button', { name: t('issueReport.shot.clear') }));
    expect(within(dialog).queryByRole('button', { name: t('issueReport.shot.undo') })).toBeNull();
  });

  it('Done closes the dialog and KEEPS the strokes; the toggle shows marks exist; the preview shows the composed picture', () => {
    openWithShot();
    fireEvent.click(screen.getByTestId('issue-report-toggle-circle'));
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    picture.getBoundingClientRect = RECT(1000, 500);
    fireEvent.pointerDown(picture, { clientX: 300, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(picture, { pointerId: 1 });
    fireEvent.click(screen.getByTestId('issue-report-mark-done'));
    expect(screen.queryByTestId('issue-report-mark-dialog')).toBeNull();
    expect(screen.getByTestId('issue-report-toggle-circle')).toHaveAttribute('data-marked', 'true');
    expect(screen.getByTestId('issue-report-toggle-circle')).toHaveAccessibleName(`${t('issueReport.shot.circle')}, ${t('issueReport.mark.hasMarks')}`);
    const lastCompose = mockCompose.mock.calls.at(-1);
    expect(lastCompose?.[1]).toEqual([[{ x: 0.3, y: 0.2 }]]);
    // SG-10: the preview draws exactly the composed picture (same size).
    const composed = mockCompose.mock.results.at(-1)?.value as HTMLCanvasElement;
    const preview = screen.getByTestId('issue-report-shot-canvas') as HTMLCanvasElement;
    expect([preview.width, preview.height]).toEqual([composed.width, composed.height]);
  });

  it('Escape closes and keeps the strokes; tapping the preview reopens with them', () => {
    openWithShot();
    fireEvent.click(screen.getByTestId('issue-report-toggle-circle'));
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    picture.getBoundingClientRect = RECT(800, 400);
    fireEvent.pointerDown(picture, { clientX: 400, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(picture, { pointerId: 1 });
    fireEvent.keyDown(screen.getByTestId('issue-report-mark-dialog'), { key: 'Escape' });
    expect(screen.queryByTestId('issue-report-mark-dialog')).toBeNull();
    // The drawer is still open (Escape closed only the top dialog).
    expect(screen.getByTestId('issue-report-drawer')).toBeInTheDocument();
    expect(mockCompose.mock.calls.at(-1)?.[1]).toEqual([[{ x: 0.5, y: 0.5 }]]);
    fireEvent.click(screen.getByTestId('issue-report-shot-open'));
    const reopened = screen.getByTestId('issue-report-mark-dialog');
    expect(within(reopened).getByRole('button', { name: t('issueReport.shot.undo') })).toBeInTheDocument();
  });

  it('SA should-fix 3: Remove and Take it again leave the marking dialog closed', async () => {
    mockCapture.mockResolvedValue({ ok: true, canvas: hiddenCanvas });
    openWithShot();
    fireEvent.click(screen.getByTestId('issue-report-toggle-circle'));
    expect(screen.getByTestId('issue-report-mark-dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('issue-report-mark-dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.retake') }));
    });
    expect(screen.queryByTestId('issue-report-mark-dialog')).toBeNull();
    expect(screen.getByTestId('issue-report-toggle-circle')).toHaveAttribute('data-marked', 'false');
  });

  it('the close button is labelled and keeps the strokes; Done and Undo are labelled buttons', () => {
    openWithShot();
    fireEvent.click(screen.getByTestId('issue-report-toggle-circle'));
    const dialog = screen.getByTestId('issue-report-mark-dialog');
    expect(within(dialog).getByRole('button', { name: t('issueReport.mark.done') })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: t('issueReport.mark.close') }));
    expect(screen.queryByTestId('issue-report-mark-dialog')).toBeNull();
  });

  it('Send: the report first, then the composed picture with hidden and drawn (SG-10, OQ-S15)', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    openWithShot();
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(screen.getByTestId('issue-report-success')).toBeInTheDocument());
    expect(mockJpeg.mock.calls[0][0]).toEqual(expect.objectContaining({ base: 'hidden' }));
    expect(mockUploadShot).toHaveBeenCalledWith(expect.objectContaining({ reference: 'R-7K3M9Q2X', hidden: true, drawn: false }));
    expect(screen.queryByTestId('issue-report-picture-missing')).toBeNull();
  });

  it('a failed upload: the report stands and success says it was sent without the picture', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    mockUploadShot.mockResolvedValue(false);
    openWithShot();
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(await screen.findByTestId('issue-report-picture-missing')).toHaveTextContent(t('issueReport.success.noPicture'));
  });

  it('a removed picture is never uploaded', async () => {
    fetchMock.mockResolvedValue(answer(201, { success: true, data: { reference: 'R-7K3M9Q2X' } }));
    openWithShot();
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(screen.getByTestId('issue-report-success')).toBeInTheDocument());
    expect(mockUploadShot).not.toHaveBeenCalled();
    expect(mockJpeg).not.toHaveBeenCalled();
  });

  it('while a picture is kept, the closing line says "Apart from the picture above" (G-5)', () => {
    openWithShot();
    fireEvent.click(screen.getByRole('button', { expanded: false, name: /10/ }));
    expect(screen.getByText(t('issueReport.details.closingWithPicture'))).toBeInTheDocument();
  });
});

describe('SA code review: the screenshot paths found in review', () => {
  const SHOT_ACCESS: IssueReportingAccess = { ...ACCESS, screenshotEnabled: true };
  const canvas = (id: string) => ({ width: 1440, height: 900, id }) as unknown as HTMLCanvasElement;

  beforeEach(() => {
    mockCapture.mockReset();
    mockCompose.mockReset();
    mockCompose.mockImplementation((base: { id: string }) => composedCanvas(144, 90, { base: base.id }));
  });

  it('item 2: hiding off, Take it again, hiding back on takes a hidden picture; the section is never empty', async () => {
    mockCapture.mockResolvedValueOnce({ ok: true, canvas: canvas('unhidden-1') });
    mockCapture.mockResolvedValueOnce({ ok: true, canvas: canvas('unhidden-2') });
    mockCapture.mockResolvedValueOnce({ ok: true, canvas: canvas('hidden-2') });
    render(<IssueReportDrawer isOpen onClose={jest.fn()} access={SHOT_ACCESS} initialShot={{ ok: true, canvas: canvas('hidden-1') }} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.retake') }));
    });
    expect(mockCapture).toHaveBeenLastCalledWith(false);
    await act(async () => {
      fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    });
    expect(mockCapture).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('issue-report-toggle-hide')).toHaveAttribute('aria-pressed', 'true');
    expect(mockCompose.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ id: 'hidden-2' }));
    expect(screen.getByRole('img', { name: t('issueReport.shot.alt') })).toBeInTheDocument();
  });

  it('item 2: if that hidden picture fails, the failed state offers Take it again', async () => {
    mockCapture.mockResolvedValueOnce({ ok: true, canvas: canvas('unhidden-1') });
    mockCapture.mockResolvedValueOnce({ ok: true, canvas: canvas('unhidden-2') });
    mockCapture.mockResolvedValueOnce({ ok: false, reason: 'timeout' });
    render(<IssueReportDrawer isOpen onClose={jest.fn()} access={SHOT_ACCESS} initialShot={{ ok: true, canvas: canvas('hidden-1') }} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.retake') }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('issue-report-toggle-hide'));
    });
    expect(screen.getByText(t('issueReport.shot.failed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('issueReport.shot.retake') })).toBeInTheDocument();
  });

  it('item 8: Send report is disabled while a picture is being taken', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockCapture.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<IssueReportDrawer isOpen onClose={jest.fn()} access={SHOT_ACCESS} initialShot={{ ok: true, canvas: canvas('hidden-1') }} />);
    fireEvent.change(textarea(), { target: { value: 'The total is wrong' } });
    expect(sendButton()).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.remove') }));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: t('issueReport.shot.retake') }));
    });
    expect(sendButton()).toBeDisabled();
    await act(async () => {
      finish({ ok: true, canvas: canvas('hidden-2') });
    });
    expect(sendButton()).toBeEnabled();
  });
});

describe('StrictMode fix (c): pictures survive the dev double mount and are freed on a real unmount', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockCompose.mockReset();
    mockCompose.mockImplementation(() => composedCanvas(10, 10));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('inside <StrictMode> the initial picture stays 10 x 10 after mount and timers; after unmount and timers it is 0 x 0', () => {
    const shot = { width: 10, height: 10 } as unknown as HTMLCanvasElement;
    const view = render(
      <StrictMode>
        <IssueReportDrawer isOpen onClose={jest.fn()} access={{ ...ACCESS, screenshotEnabled: true }} initialShot={{ ok: true, canvas: shot }} />
      </StrictMode>,
    );
    expect([shot.width, shot.height]).toEqual([10, 10]);
    act(() => {
      jest.runAllTimers();
    });
    expect([shot.width, shot.height]).toEqual([10, 10]);
    view.unmount();
    act(() => {
      jest.runAllTimers();
    });
    expect([shot.width, shot.height]).toEqual([0, 0]);
  });
});
