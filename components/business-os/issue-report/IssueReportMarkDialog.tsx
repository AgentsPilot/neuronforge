'use client';

/**
 * "Circle the problem" in a LARGE dialog (Offir, 2026-12-13; user side
 * workplan task H.5; requirement 2.4c, SG-4, SG-10; SA OQ-S17).
 *
 * The drawer's preview is small, so marking it accurately is hard. Turning
 * "Circle the problem" on, or tapping the preview, opens this dialog: the same
 * composed picture, as large as the viewport allows with its aspect ratio
 * kept, full screen on a phone. The same freehand strokes, Undo and Clear,
 * and a clear Done. Escape and the close button also close it and KEEP the
 * strokes drawn so far.
 *
 * - Strokes are kept from 0 to 1 across the picture (`pointOnPicture`), so a
 *   stroke drawn here lands on the same spot of the small preview and of the
 *   uploaded JPEG. The drawer composes ONE picture (base + strokes) that this
 *   dialog shows, the preview shows, and Send uploads (SG-10).
 * - `touch-action: none` on the canvas, so the page does not scroll while
 *   drawing on a touch screen.
 * - Keyboard: the dialog primitive traps focus and Escape closes; Undo, Clear,
 *   Done and the close button are labelled. Drawing itself is pointer-only, a
 *   recorded limit (OQ-S17): a keyboard user sends a full report without it.
 * - The display canvas's pixels are freed only on a REAL unmount, the drawer's
 *   StrictMode-safe release (a dev double mount must not blank the picture).
 */

import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { IssueReportStroke, IssueReportStrokePoint } from '@/lib/business-os/issue-reports/capture/issueReportCompose';

/** The smallest move, in picture units, that adds a point to a stroke. */
export const ISSUE_REPORT_STROKE_MIN_STEP = 0.004;

/**
 * A pointer position as a point on the picture, from 0 to 1 on each axis,
 * whatever size the picture is shown at. Null for an element with no size.
 */
export function pointOnPicture(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): IssueReportStrokePoint | null {
  if (!rect.width || !rect.height) return null;
  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  };
}

/** Free a canvas's pixels on a REAL unmount only (the drawer's StrictMode-safe pattern). */
function useReleaseOnUnmount(ref: RefObject<HTMLCanvasElement | null>) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const canvas = ref.current;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (!mounted.current && canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }, 0);
    };
  }, [ref]);
}

export interface IssueReportMarkDialogProps {
  open: boolean;
  /** The composed picture (base + strokes), drawn as is. */
  composed: HTMLCanvasElement | null;
  strokes: readonly IssueReportStroke[];
  onStrokesChange: (strokes: IssueReportStroke[]) => void;
  /** Done, Escape and the close button all land here; the strokes are kept. */
  onClose: () => void;
}

const LINK = 'min-h-[40px] px-3 text-sm font-medium text-[var(--v2-primary)] hover:underline';

export function IssueReportMarkDialog({ open, composed, strokes, onStrokesChange, onClose }: IssueReportMarkDialogProps) {
  const { t, isRTL } = useLanguage();

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        dir={isRTL ? 'rtl' : 'ltr'}
        data-testid="issue-report-mark-dialog"
        closeLabel={t('issueReport.mark.close')}
        // Full screen on a phone; nearly the whole viewport from `sm` up. The
        // primitive's max-w-lg is lifted inline: its classes do not merge.
        className="flex flex-col gap-3 h-[100dvh] w-screen rounded-none p-3 sm:h-[94dvh] sm:w-[96vw] sm:rounded-lg sm:p-4"
        style={{ maxWidth: 'none' }}
      >
        <div className="flex flex-col gap-1 pe-10">
          <DialogTitle className="text-lg font-bold text-[var(--v2-text-primary)]">{t('issueReport.shot.circle')}</DialogTitle>
          <DialogDescription className="text-sm text-red-700 dark:text-red-300">{t('issueReport.shot.drawHint')}</DialogDescription>
        </div>
        {open && composed && <MarkCanvas composed={composed} strokes={strokes} onStrokesChange={onStrokesChange} />}
        <div className="flex flex-wrap items-center justify-end gap-2">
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
          <button
            type="button"
            onClick={onClose}
            data-testid="issue-report-mark-done"
            className="min-h-[44px] rounded-[10px] bg-[var(--v2-primary)] px-5 text-[15px] font-semibold text-white ap-primary-lift"
          >
            {t('issueReport.mark.done')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MarkCanvas({
  composed,
  strokes,
  onStrokesChange,
}: {
  composed: HTMLCanvasElement;
  strokes: readonly IssueReportStroke[];
  onStrokesChange: (strokes: IssueReportStroke[]) => void;
}) {
  const { t } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const strokesRef = useRef<IssueReportStroke[]>([...strokes]);
  strokesRef.current = [...strokes];
  useReleaseOnUnmount(canvasRef);

  // The same composed picture the preview shows and Send uploads (SG-10).
  useEffect(() => {
    const target = canvasRef.current;
    if (!target || !composed.width || !composed.height) return;
    target.width = composed.width;
    target.height = composed.height;
    target.getContext('2d')?.drawImage(composed, 0, 0);
  }, [composed]);

  function pointOf(event: ReactPointerEvent<HTMLCanvasElement>) {
    return pointOnPicture(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    const point = pointOf(event);
    if (!point) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; drawing works without it.
    }
    drawing.current = true;
    const next = [...strokesRef.current.map((s) => [...s]), [point]];
    // SA should-fix 1: a busy phone can fire several moves before React
    // re-renders; the ref holds the latest strokes so no point is dropped.
    strokesRef.current = next;
    onStrokesChange(next);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const point = pointOf(event);
    if (!point) return;
    const next = strokesRef.current.map((stroke) => [...stroke]);
    const last = next[next.length - 1];
    if (!last) return;
    const prev = last[last.length - 1];
    if (Math.abs(prev.x - point.x) + Math.abs(prev.y - point.y) < ISSUE_REPORT_STROKE_MIN_STEP) return;
    last.push(point);
    strokesRef.current = next;
    onStrokesChange(next);
  }

  function onPointerUp() {
    drawing.current = false;
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t('issueReport.shot.altDrawing')}
        data-testid="issue-report-mark-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onPointerUp}
        className="block cursor-crosshair select-none rounded-[10px] border border-[var(--v2-border)] bg-[var(--v2-surface-hover)]"
        // Largest size that fits, aspect ratio kept (a canvas keeps its own ratio under max limits).
        style={{ touchAction: 'none', maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto' }}
      />
    </div>
  );
}
