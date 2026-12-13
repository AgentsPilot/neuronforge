'use client';

/**
 * "Report an issue": the drawer (user side workplan
 * BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md Phases A to D; the
 * approved mockup `Main.dc.html` is the binding spec, §5a M-3 to M-21, with
 * the deviations of §5b; requirement slices 1.5, 2.1 to 2.3, §15.4).
 *
 * - `components/ui/sheet` (RC-1), right side in left-to-right languages and
 *   left in Hebrew (`side={isRTL ? 'left' : 'right'}` with `dir` on the
 *   content, the expression of the product's other drawers, G-9). About 440 px,
 *   full width on phones. Loaded lazily through `lazyDialogs.tsx`.
 * - Opening makes NO API request (§9). The details (device, recent errors and
 *   failed requests) are read from the browser when the drawer opens, and that
 *   same snapshot is what is listed and what is sent.
 * - States: the form (with a banner on a refused or failed send, text and chip
 *   kept), Sending, and the success view with the reference and Done.
 * - Close or Escape discards everything: the content unmounts when closed, so
 *   the next open starts fresh (§15.2 Closing). Nothing is stored in the
 *   browser.
 * - Focus: Radix moves it in and keeps it in; on close it returns to the
 *   header button (`returnFocusRef`). The success heading and a banner take
 *   focus when they appear, and both are announced (`role="status"` /
 *   `role="alert"`).
 *
 * The screenshot (2.4b, 2.4c), only when the server opened it for the account:
 * the header takes the first picture BEFORE the drawer opens (capture, then
 * open, OQ-S19 a) and passes it in as `initialShot`. "Hide my details" is on
 * at every open (SG-3); switching it off takes an unhidden picture, switching
 * it back on drops that one (D-17). "Take it again" and the toggle take their
 * picture with the drawer open; the capture filter leaves the drawer and its
 * dimming out (RC-4). The one composed picture is shown and, after the report
 * is stored, uploaded (SG-10, OQ-S15); a failed upload never touches the
 * report. Closing discards every picture and stroke (SG-2).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { X, Check } from 'lucide-react';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import {
  ISSUE_REPORT_CATEGORY_HINTS,
  ISSUE_REPORT_MESSAGE_MIN_LENGTH,
  ISSUE_REPORT_PAGE_MAX_LENGTH,
  type IssueReportCategoryHint,
} from '@/lib/business-os/issue-reports/issueReportModel';
import {
  ISSUE_REPORT_REMOVABLE_KEYS,
  type IssueReportDevice,
  type IssueReportErrorEntry,
  type IssueReportRemovableKey,
  type IssueReportRequestEntry,
} from '@/lib/business-os/issue-reports/issueReportContext';
import { collectIssueReportDevice, describeIssueReportDevice } from '@/lib/business-os/issue-reports/issueReportDevice';
import { readIssueReportRecorder } from '@/lib/business-os/issue-reports/issueReportRecorder';
import { buildIssueReportPayload } from '@/lib/business-os/issue-reports/issueReportPayload';
import { normaliseIssueReportPath } from '@/lib/business-os/issue-reports/issueReportRedact';
import type { IssueReportingAccess } from '@/lib/business-os/issue-reports/issueReportAccessView';
import { useIssueReportSubmit } from '@/hooks/useIssueReportSubmit';
import { IssueReportDetails } from '@/components/business-os/issue-report/IssueReportDetails';
import { IssueReportScreenshot, type IssueReportShotView } from '@/components/business-os/issue-report/IssueReportScreenshot';
import { IssueReportMarkDialog } from '@/components/business-os/issue-report/IssueReportMarkDialog';
import { IssueReportCaptureOverlay } from '@/components/business-os/issue-report/IssueReportCaptureOverlay';
import type { IssueReportCaptureResult } from '@/lib/business-os/issue-reports/capture/issueReportCapture';
import { captureWithinTapBudget } from '@/lib/business-os/issue-reports/capture/issueReportCaptureLoader';
import {
  composeIssueReportPicture,
  issueReportJpeg,
  type IssueReportStroke,
} from '@/lib/business-os/issue-reports/capture/issueReportCompose';
import { postIssueReportScreenshot } from '@/lib/business-os/issue-reports/issueReportScreenshotUpload';

export interface IssueReportDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  access: IssueReportingAccess;
  /** The header button, so focus goes back to it on close. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** The picture the header took before opening (screenshot open only). */
  initialShot?: IssueReportCaptureResult | null;
}

const CHIP_LABEL_KEY: Record<IssueReportCategoryHint, string> = {
  bug: 'issueReport.chips.bug',
  support: 'issueReport.chips.support',
  feature: 'issueReport.chips.feature',
};

/** Code points after trimming, as the route counts (issueReportModel). */
function messageLength(text: string): number {
  return Array.from(text.trim()).length;
}

export function IssueReportDrawer({ isOpen, onClose, access, returnFocusRef, initialShot = null }: IssueReportDrawerProps) {
  const { isRTL } = useLanguage();
  const side = isRTL ? 'left' : 'right';

  return (
    <Sheet open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side={side}
        dir={isRTL ? 'rtl' : 'ltr'}
        data-side={side}
        data-testid="issue-report-drawer"
        aria-describedby={undefined}
        // The built-in close (the sheet's last child) is replaced by the
        // mockup's 44 px close in the header, with a translated name.
        className="w-full sm:max-w-[440px] p-0 bg-[var(--v2-surface)] border-[var(--v2-border)] overflow-hidden flex flex-col [&>button:last-child]:hidden"
        onCloseAutoFocus={(event: Event) => {
          const target = returnFocusRef?.current;
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        {isOpen && <IssueReportDrawerBody access={access} onDone={onClose} initialShot={initialShot} />}
      </SheetContent>
    </Sheet>
  );
}

type Banner = 'hourly' | 'daily' | 'not_stored' | null;

/** Free a canvas's pixels now rather than at the next collection (SG-2). */
function release(canvas: HTMLCanvasElement | null): void {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function IssueReportDrawerBody({
  access,
  onDone,
  initialShot,
}: {
  access: IssueReportingAccess;
  onDone: () => void;
  initialShot: IssueReportCaptureResult | null;
}) {
  const { t, language, isRTL } = useLanguage();
  const { state, submit } = useIssueReportSubmit();

  const [categoryHint, setCategoryHint] = useState<IssueReportCategoryHint | null>(null);
  const [message, setMessage] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [removed, setRemoved] = useState<ReadonlySet<IssueReportRemovableKey>>(() => new Set());
  const [banner, setBanner] = useState<Banner>(null);

  // The screenshot (2.4b, 2.4c). Hidden picture first; the unhidden one only on request (D-17).
  const shotOpen = access.screenshotEnabled;
  const [hiddenBase, setHiddenBase] = useState<HTMLCanvasElement | null>(() => (initialShot?.ok ? initialShot.canvas : null));
  const [unhiddenBase, setUnhiddenBase] = useState<HTMLCanvasElement | null>(null);
  const [shotView, setShotView] = useState<IssueReportShotView>(() => (initialShot?.ok ? 'picture' : 'failed'));
  const [hide, setHide] = useState(true);
  // Offir 2026-12-13 (H.5): "Circle the problem" opens a large marking dialog.
  const [markOpen, setMarkOpen] = useState(false);
  const [strokes, setStrokes] = useState<IssueReportStroke[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pictureMissing, setPictureMissing] = useState(false);

  const base = hide ? hiddenBase : unhiddenBase;
  const composed = useMemo(() => (shotOpen && base ? composeIssueReportPicture(base, strokes) : null), [shotOpen, base, strokes]);
  const pictureKept = shotOpen && shotView === 'picture' && composed !== null;

  const capture = useCallback(async (hidden: boolean): Promise<HTMLCanvasElement | null> => {
    setCapturing(true);
    try {
      // One 2-second budget from the tap, download included (SA code review 5).
      const result = await captureWithinTapBudget(hidden);
      return result.ok ? result.canvas : null;
    } catch {
      return null;
    } finally {
      setCapturing(false);
    }
  }, []);

  const toggleHide = useCallback(async () => {
    if (hide) {
      const unhidden = unhiddenBase ?? (await capture(false));
      if (!unhidden) return;
      setUnhiddenBase(unhidden);
      setHide(false);
    } else {
      // SA code review 2: after a retake with hiding off there is no hidden
      // picture any more, so take one now; if that fails, offer "Take it again".
      let hidden = hiddenBase;
      if (!hidden) {
        hidden = await capture(true);
        if (hidden) setHiddenBase(hidden);
        else setShotView('failed');
      }
      setHide(true);
      release(unhiddenBase);
      setUnhiddenBase(null);
    }
  }, [hide, hiddenBase, unhiddenBase, capture]);

  const retake = useCallback(async () => {
    // SA should-fix 3: a retake closes any marking dialog; the strokes go with the old picture.
    setMarkOpen(false);
    setStrokes([]);
    setShotView('capturing');
    const picture = await capture(hide);
    if (hide) {
      release(hiddenBase);
      setHiddenBase(picture);
      release(unhiddenBase);
      setUnhiddenBase(null);
    } else {
      release(unhiddenBase);
      setUnhiddenBase(picture);
      release(hiddenBase);
      setHiddenBase(null);
    }
    setShotView(picture ? 'picture' : 'failed');
  }, [capture, hide, hiddenBase, unhiddenBase]);

  const removeShot = useCallback(() => {
    release(hiddenBase);
    release(unhiddenBase);
    setHiddenBase(null);
    setUnhiddenBase(null);
    setStrokes([]);
    setMarkOpen(false);
    setShotView('removed');
  }, [hiddenBase, unhiddenBase]);

  // Closing discards every picture (SG-2): the body unmounts on close.
  const basesRef = useRef<Array<HTMLCanvasElement | null>>([]);
  basesRef.current = [hiddenBase, unhiddenBase];
  // Free them only on a REAL unmount. React StrictMode (dev) runs this cleanup
  // once on a simulated unmount and then mounts again with the same state, so
  // releasing at once zeroed the picture still in use and drawImage threw
  // InvalidStateError (localhost, 2026-12-11). The release waits one tick and
  // is skipped if the body mounted again meanwhile.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const bases = basesRef.current;
      setTimeout(() => {
        if (!mountedRef.current) bases.forEach(release);
      }, 0);
    };
  }, []);

  // One snapshot, taken when the drawer opens: what is listed is what is sent.
  const snapshot = useMemo(() => {
    const page = typeof window !== 'undefined' ? window.location.pathname : '/';
    let device: IssueReportDevice | undefined;
    let errors: IssueReportErrorEntry[] = [];
    let failedRequests: IssueReportRequestEntry[] = [];
    if (access.contextEnabled && typeof window !== 'undefined') {
      device = collectIssueReportDevice({
        userAgent: window.navigator.userAgent,
        maxTouchPoints: window.navigator.maxTouchPoints,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      const recorded = readIssueReportRecorder();
      errors = recorded.errors;
      failedRequests = recorded.failedRequests;
    }
    return {
      page: normaliseIssueReportPath(page, ISSUE_REPORT_PAGE_MAX_LENGTH),
      openedAt: new Date(),
      device,
      errors,
      failedRequests,
    };
    // Taken once per open: the body unmounts on close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ui = useMemo(() => ({ language, direction: isRTL ? ('rtl' as const) : ('ltr' as const) }), [language, isRTL]);

  const time = useMemo(
    () => new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(snapshot.openedAt),
    [language, snapshot.openedAt],
  );

  const values = useMemo((): Record<IssueReportRemovableKey, string[]> => {
    const none = [t('issueReport.details.none')];
    const deviceLine = snapshot.device
      ? describeIssueReportDevice(snapshot.device, t(`issueReport.device.${snapshot.device.deviceClass}`))
      : t('issueReport.details.none');
    return {
      device: [deviceLine],
      language: [t(`issueReport.details.language.${language}`)],
      timezone: [t('issueReport.details.serverAdded')],
      plan: [t('issueReport.details.serverAdded')],
      // RC-11: the exact redacted lines that will be sent.
      errors: snapshot.errors.length > 0 ? snapshot.errors.map((entry) => `${entry.type}: ${entry.message}`) : none,
      requests:
        snapshot.failedRequests.length > 0
          ? snapshot.failedRequests.map((entry) => {
              const where = entry.otherOrigin || entry.path === null ? t('issueReport.details.otherOrigin') : entry.path;
              const result = entry.status === null ? t('issueReport.details.noAnswer') : String(entry.status);
              return `${entry.method} ${where} · ${result}`;
            })
          : none,
    };
  }, [snapshot, language, t]);

  const length = messageLength(message);
  const canSend = length >= ISSUE_REPORT_MESSAGE_MIN_LENGTH;
  const kept = access.contextEnabled ? ISSUE_REPORT_REMOVABLE_KEYS.filter((key) => !removed.has(key)).length : 0;
  const count = 3 + kept + (pictureKept ? 1 : 0);

  const toggleRemoved = useCallback((key: IssueReportRemovableKey) => {
    setRemoved((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const send = useCallback(async () => {
    if (!canSend) return;
    setBanner(null);
    const payload = buildIssueReportPayload({
      message,
      categoryHint,
      page: snapshot.page,
      contextEnabled: access.contextEnabled,
      device: snapshot.device,
      ui,
      errors: snapshot.errors,
      failedRequests: snapshot.failedRequests,
      removed,
    });
    // The picture is composed now, so what is sent is what was shown (SG-10).
    const toSend = pictureKept ? composed : null;
    const drawn = strokes.length > 0;
    const hidden = hide;
    if (toSend) setUploading(true);
    const outcome = await submit(payload);
    if (!outcome) {
      setUploading(false);
      return;
    }
    if (outcome.kind === 'sent' && toSend) {
      // Second request, after the report is stored (OQ-S15). Never touches the report.
      const jpeg = await issueReportJpeg(toSend);
      const attached = jpeg ? await postIssueReportScreenshot({ reference: outcome.reference, jpeg, hidden, drawn }) : false;
      setPictureMissing(!attached);
    }
    setUploading(false);
    if (outcome.kind === 'rate_limited') setBanner(outcome.window);
    else if (outcome.kind === 'not_stored') setBanner('not_stored');
  }, [canSend, message, categoryHint, snapshot, access.contextEnabled, ui, removed, submit, pictureKept, composed, strokes, hide]);

  const sending = state.status === 'sending' || uploading;
  const sent = state.status === 'done' && state.outcome.kind === 'sent' ? state.outcome.reference : null;

  // Focus follows what appears: the banner, or the success heading.
  const bannerRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (banner && !sending) bannerRef.current?.focus();
  }, [banner, sending]);
  useEffect(() => {
    if (sent) successRef.current?.focus();
  }, [sent]);

  return (
    <>
      <IssueReportCaptureOverlay visible={capturing} />
      <div className="flex items-center justify-between border-b border-[var(--v2-border)] px-5 py-4">
        <SheetTitle className="m-0 text-lg font-bold text-[var(--v2-text-primary)] text-start">{t('issueReport.title')}</SheetTitle>
        <SheetClose
          className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[var(--v2-text-secondary)] hover:bg-[var(--v2-surface-hover)]"
          aria-label={t('issueReport.close')}
        >
          <X className="h-[18px] w-[18px]" aria-hidden="true" />
        </SheetClose>
      </div>

      {sending && (
        <div role="status" className="flex flex-1 items-center justify-center text-[15px] text-[var(--v2-text-secondary)]">
          {t('issueReport.sending')}
        </div>
      )}

      {!sending && sent && (
        <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3.5 p-8 text-center" data-testid="issue-report-success">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/40">
            <Check className="h-7 w-7 text-green-800 dark:text-green-300" aria-hidden="true" />
          </span>
          <h3 ref={successRef} tabIndex={-1} className="m-0 text-xl font-bold text-[var(--v2-text-primary)] outline-none">
            {t('issueReport.success.title')}
          </h3>
          <div className="text-sm text-[var(--v2-text-secondary)]">{t('issueReport.success.referenceLabel')}</div>
          <div
            className="rounded-[10px] bg-[var(--v2-surface-hover)] px-4 py-2 font-mono text-[22px] font-medium tracking-[0.04em] text-[var(--v2-text-primary)]"
            dir="ltr"
            data-testid="issue-report-reference"
          >
            <bdi>{sent}</bdi>
          </div>
          <p className="m-0 max-w-[340px] text-sm leading-normal text-[var(--v2-text-secondary)]">
            {access.canEmailCopy ? t('issueReport.success.emailed') : t('issueReport.success.phoneOnly')}
          </p>
          {pictureMissing && (
            <p className="m-0 max-w-[340px] text-sm leading-normal text-[var(--v2-text-secondary)]" data-testid="issue-report-picture-missing">
              {t('issueReport.success.noPicture')}
            </p>
          )}
          <button
            type="button"
            onClick={onDone}
            className="mt-1.5 min-h-[44px] rounded-[10px] bg-[var(--v2-primary)] px-5 text-[15px] font-semibold text-white ap-primary-lift"
          >
            {t('issueReport.success.done')}
          </button>
        </div>
      )}

      {!sending && !sent && (
        <>
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
            {banner && (
              <div
                ref={bannerRef}
                tabIndex={-1}
                role="alert"
                data-testid={`issue-report-banner-${banner}`}
                className={
                  banner === 'not_stored'
                    ? 'rounded-[10px] bg-red-50 px-3.5 py-3 text-sm leading-snug text-red-800 outline-none dark:bg-red-950/40 dark:text-red-200'
                    : 'rounded-[10px] bg-amber-50 px-3.5 py-3 text-sm leading-snug text-amber-800 outline-none dark:bg-amber-950/40 dark:text-amber-200'
                }
              >
                {banner === 'hourly'
                  ? t('issueReport.error.hourly')
                  : banner === 'daily'
                    ? t('issueReport.error.daily')
                    : t('issueReport.error.notStored')}
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <div className="text-sm font-semibold text-[var(--v2-text-primary)]" id="issue-report-chips-label">
                {t('issueReport.chips.heading')}{' '}
                <span className="font-normal text-[var(--v2-text-secondary)]">{t('issueReport.chips.optional')}</span>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="issue-report-chips-label">
                {ISSUE_REPORT_CATEGORY_HINTS.map((hint) => {
                  const on = categoryHint === hint;
                  return (
                    <button
                      key={hint}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setCategoryHint(on ? null : hint)}
                      className={
                        on
                          ? 'min-h-[40px] rounded-full border border-[var(--v2-primary)] bg-[var(--v2-primary)]/10 px-3.5 text-sm font-medium text-[var(--v2-primary)]'
                          : 'min-h-[40px] rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3.5 text-sm font-medium text-[var(--v2-text-primary)] hover:border-[var(--v2-primary)]'
                      }
                    >
                      {t(CHIP_LABEL_KEY[hint])}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="issue-report-message" className="text-sm font-semibold text-[var(--v2-text-primary)]">
                {t('issueReport.message.label')}
              </label>
              <textarea
                id="issue-report-message"
                rows={4}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder={t('issueReport.message.placeholder')}
                aria-describedby="issue-report-message-hint"
                className="w-full resize-y rounded-[10px] border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3.5 py-3 text-sm leading-normal text-[var(--v2-text-primary)]"
              />
              <div id="issue-report-message-hint" className="text-xs text-[var(--v2-text-secondary)]" data-testid="issue-report-hint">
                {canSend ? t('issueReport.message.hintOk') : t('issueReport.message.hintShort', { n: length })}
              </div>
            </div>

            {shotOpen && (
              <IssueReportScreenshot
                view={capturing && shotView !== 'picture' ? 'capturing' : shotView}
                composed={composed}
                hide={hide}
                strokes={strokes}
                onToggleHide={toggleHide}
                onOpenMark={() => setMarkOpen(true)}
                onStrokesChange={setStrokes}
                onRemove={removeShot}
                onRetake={retake}
              />
            )}
            {shotOpen && (
              <IssueReportMarkDialog
                open={markOpen && shotView === 'picture' && composed !== null}
                composed={composed}
                strokes={strokes}
                onStrokesChange={setStrokes}
                onClose={() => setMarkOpen(false)}
              />
            )}

            <IssueReportDetails
              page={snapshot.page}
              time={time}
              accountIdShort={access.accountIdShort}
              contextEnabled={access.contextEnabled}
              values={values}
              removed={removed}
              onToggleRemoved={toggleRemoved}
              isOpen={detailsOpen}
              onToggleOpen={() => setDetailsOpen((open) => !open)}
              count={count}
              pictureKept={pictureKept}
            />
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[var(--v2-border)] px-5 py-3.5">
            <span className="text-[13px] text-[var(--v2-text-secondary)]">{access.canEmailCopy ? t('issueReport.footer.email') : ''}</span>
            <button
              type="button"
              onClick={send}
              disabled={!canSend || capturing}
              className={
                canSend && !capturing
                  ? 'min-h-[44px] rounded-[10px] bg-[var(--v2-primary)] px-5 text-[15px] font-semibold text-white ap-primary-lift'
                  : 'min-h-[44px] cursor-not-allowed rounded-[10px] bg-[var(--v2-primary)]/30 px-5 text-[15px] font-semibold text-[var(--v2-primary)]'
              }
            >
              {t('issueReport.send')}
            </button>
          </div>
        </>
      )}
    </>
  );
}
