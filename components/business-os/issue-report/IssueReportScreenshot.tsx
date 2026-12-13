'use client';

/**
 * "This is what you were looking at": the picture, hiding, circling, remove
 * and retake (user side workplan G.6, H.1 to H.3; mockup M-8 to M-13;
 * requirement 2.4b, 2.4c, SG-3, SG-9, SG-10, SG-15; Offir B-22; SA OQ-S17).
 *
 * Presentational over the drawer's state: the drawer owns the pictures and
 * the strokes, and composes the one picture (`composed`) that is both shown
 * here and sent (SG-10). This draws that canvas into the visible one.
 *
 * Drawing (2.4c), changed by Offir 2026-12-13 (task H.5): the preview is not
 * drawn on any more. "Circle the problem", or tapping the preview, opens the
 * large IssueReportMarkDialog, where the strokes are drawn; the toggle shows
 * on while marks exist. Strokes are kept from 0 to 1 across the picture, so
 * they line up here. Drawing is optional: a keyboard or screen-reader user
 * sends a full report without it (OQ-S17).
 */

import { useEffect, useRef } from 'react';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { IssueReportStroke } from '@/lib/business-os/issue-reports/capture/issueReportCompose';

export type IssueReportShotView = 'picture' | 'removed' | 'failed' | 'capturing';

export interface IssueReportScreenshotProps {
  view: IssueReportShotView;
  /** The composed picture (base + strokes), shown as is. */
  composed: HTMLCanvasElement | null;
  hide: boolean;
  strokes: readonly IssueReportStroke[];
  onToggleHide: () => void;
  /** Opens the large marking dialog (the toggle, and a tap on the preview). */
  onOpenMark: () => void;
  onStrokesChange: (strokes: IssueReportStroke[]) => void;
  onRemove: () => void;
  onRetake: () => void;
}

const LINK = 'min-h-[32px] px-1.5 text-[13px] font-medium text-[var(--v2-primary)] hover:underline';

function Toggle({
  on,
  label,
  onClick,
  testId,
  opensDialog = false,
  accessibleName,
}: {
  on: boolean;
  label: string;
  onClick: () => void;
  testId: string;
  opensDialog?: boolean;
  accessibleName?: string;
}) {
  return (
    <button
      type="button"
      {...(opensDialog ? { 'aria-haspopup': 'dialog' as const, 'data-marked': on ? 'true' : 'false' } : { 'aria-pressed': on })}
      aria-label={accessibleName}
      onClick={onClick}
      data-testid={testId}
      className="flex min-h-[40px] items-center gap-2 text-sm text-[var(--v2-text-primary)]"
    >
      <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${on ? 'bg-[var(--v2-primary)]' : 'bg-[var(--v2-border)]'}`} aria-hidden="true">
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'start-[18px]' : 'start-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

export function IssueReportScreenshot(props: IssueReportScreenshotProps) {
  const { t } = useLanguage();
  const { view, composed, hide, strokes, onToggleHide, onOpenMark, onStrokesChange, onRemove, onRetake } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marked = strokes.length > 0;

  // Show exactly the composed picture (SG-10).
  useEffect(() => {
    const target = canvasRef.current;
    if (!target || !composed) return;
    target.width = composed.width;
    target.height = composed.height;
    const ctx = target.getContext('2d');
    ctx?.drawImage(composed, 0, 0);
  }, [composed]);

  return (
    <div className="flex flex-col gap-2" data-testid="issue-report-screenshot">
      <div className="text-sm font-semibold text-[var(--v2-text-primary)]">{t('issueReport.shot.heading')}</div>

      {view === 'capturing' && (
        <div className="flex aspect-[16/10] items-center justify-center rounded-[10px] border border-[var(--v2-border)] text-sm text-[var(--v2-text-secondary)]">
          {t('issueReport.shot.capturing')}
        </div>
      )}

      {view === 'picture' && composed && (
        <>
          {/* A tap on the preview opens the large marking dialog (Offir 2026-12-13). */}
          <button
            type="button"
            onClick={onOpenMark}
            aria-label={t('issueReport.mark.open')}
            data-testid="issue-report-shot-open"
            className="block w-full cursor-zoom-in rounded-[10px] p-0"
          >
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={t('issueReport.shot.alt')}
              data-testid="issue-report-shot-canvas"
              className="block w-full select-none rounded-[10px] border border-[var(--v2-border)] bg-[var(--v2-surface-hover)]"
            />
          </button>
          <div className="flex flex-wrap gap-x-5">
            <Toggle on={hide} label={t('issueReport.shot.hide')} onClick={onToggleHide} testId="issue-report-toggle-hide" />
            {/* SA should-fix 2: it opens a dialog, so it is not a pressed toggle;
                the switch still shows whether marks exist, and the name says so. */}
            <Toggle
              on={marked}
              label={t('issueReport.shot.circle')}
              onClick={onOpenMark}
              testId="issue-report-toggle-circle"
              opensDialog
              accessibleName={marked ? `${t('issueReport.shot.circle')}, ${t('issueReport.mark.hasMarks')}` : t('issueReport.shot.circle')}
            />
          </div>
          <p className="m-0 text-xs text-[var(--v2-text-secondary)]" data-testid="issue-report-hide-line">
            {hide ? t('issueReport.shot.hideOnLine') : t('issueReport.shot.hideOffLine')}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--v2-text-secondary)]">{t('issueReport.shot.onlyThis')}</span>
            <span className="flex gap-1">
              {strokes.length > 0 && (
                <>
                  <button type="button" className={LINK} onClick={() => onStrokesChange(strokes.slice(0, -1).map((s) => [...s]))}>
                    {t('issueReport.shot.undo')}
                  </button>
                  <button type="button" className={LINK} onClick={() => onStrokesChange([])}>
                    {t('issueReport.shot.clear')}
                  </button>
                </>
              )}
              <button type="button" className={LINK} onClick={onRemove}>
                {t('issueReport.shot.remove')}
              </button>
            </span>
          </div>
        </>
      )}

      {(view === 'removed' || view === 'failed') && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-dashed border-[var(--v2-primary)]/40 bg-[var(--v2-primary)]/5 p-3.5">
          <span className="text-[13px] text-[var(--v2-text-secondary)]">
            {view === 'removed' ? t('issueReport.shot.removed') : t('issueReport.shot.failed')}
          </span>
          <button
            type="button"
            onClick={onRetake}
            className="min-h-[40px] rounded-[10px] border border-[var(--v2-border)] bg-[var(--v2-surface)] px-3.5 text-sm font-medium text-[var(--v2-text-primary)] hover:bg-[var(--v2-surface-hover)]"
          >
            {t('issueReport.shot.retake')}
          </button>
        </div>
      )}
    </div>
  );
}
