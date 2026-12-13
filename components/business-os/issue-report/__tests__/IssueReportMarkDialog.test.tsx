/**
 * @jest-environment jsdom
 *
 * "Circle the problem" in the large dialog (Offir 2026-12-13; user side
 * workplan task H.5; requirement 2.4c, SG-10; SA OQ-S17). Strokes are kept
 * from 0 to 1 across the picture, so a point lands on the same spot at any
 * size: proved here at the preview's size and at the dialog's size.
 */

import '@testing-library/jest-dom';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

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

jest.mock('@/lib/business-os/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en', isRTL: false, t: (key: string) => key }),
}));

import { IssueReportMarkDialog, pointOnPicture } from '@/components/business-os/issue-report/IssueReportMarkDialog';
import type { IssueReportStroke } from '@/lib/business-os/issue-reports/capture/issueReportCompose';

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

describe('pointOnPicture: one coordinate system at every size', () => {
  it('the same spot of the picture is the same point at the preview size and at the dialog size', () => {
    const preview = rect(20, 40, 400, 250);
    const large = rect(100, 60, 1600, 1000);
    const spot = { x: 0.25, y: 0.6 };
    const atPreview = pointOnPicture(preview, preview.left + spot.x * preview.width, preview.top + spot.y * preview.height);
    const atLarge = pointOnPicture(large, large.left + spot.x * large.width, large.top + spot.y * large.height);
    expect(atPreview).toEqual(spot);
    expect(atLarge).toEqual(spot);
  });

  it('clamps to the picture and refuses an element with no size', () => {
    expect(pointOnPicture(rect(0, 0, 100, 100), -50, 500)).toEqual({ x: 0, y: 1 });
    expect(pointOnPicture(rect(0, 0, 0, 100), 10, 10)).toBeNull();
  });
});

describe('IssueReportMarkDialog', () => {
  function setup(strokes: IssueReportStroke[] = []) {
    const onStrokesChange = jest.fn();
    const onClose = jest.fn();
    const composed = canvas(1440, 900);
    const view = render(<IssueReportMarkDialog open composed={composed} strokes={strokes} onStrokesChange={onStrokesChange} onClose={onClose} />);
    return { onStrokesChange, onClose, composed, view };
  }

  it('opens large with the title, the hint and the picture drawn at the composed size; touch does not scroll', () => {
    const { composed } = setup();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('issueReport.shot.circle')).toBeInTheDocument();
    expect(screen.getByText('issueReport.shot.drawHint')).toBeInTheDocument();
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    expect([picture.width, picture.height]).toEqual([composed.width, composed.height]);
    expect(picture.style.touchAction).toBe('none');
    expect(screen.getByTestId('issue-report-mark-dialog').style.maxWidth).toBe('none');
  });

  it('drawing adds a stroke in picture coordinates (0 to 1), whatever the displayed size', () => {
    const { onStrokesChange } = setup();
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 750, right: 1200, bottom: 750, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(picture, { clientX: 300, clientY: 150, pointerId: 1 });
    expect(onStrokesChange).toHaveBeenLastCalledWith([[{ x: 0.25, y: 0.2 }]]);
  });

  it('SA should-fix 1: several moves before a re-render all land (the ref holds the latest strokes)', () => {
    const { onStrokesChange } = setup();
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) });
    // The parent never re-renders with new strokes here, as on a busy phone.
    fireEvent.pointerDown(picture, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(picture, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(picture, { clientX: 300, clientY: 300, pointerId: 1 });
    expect(onStrokesChange).toHaveBeenLastCalledWith([[{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }]]);
  });

  it('a move smaller than the minimum step adds no point', () => {
    const { onStrokesChange } = setup([[{ x: 0.5, y: 0.5 }]]);
    const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
    picture.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(picture, { clientX: 500, clientY: 500, pointerId: 1 });
    onStrokesChange.mockClear();
    fireEvent.pointerMove(picture, { clientX: 501, clientY: 501, pointerId: 1 });
    expect(onStrokesChange).not.toHaveBeenCalled();
  });

  it('Undo and Clear only with strokes; Undo drops the last; Clear drops all', () => {
    const { onStrokesChange } = setup([[{ x: 0.1, y: 0.1 }], [{ x: 0.2, y: 0.2 }]]);
    fireEvent.click(screen.getByRole('button', { name: 'issueReport.shot.undo' }));
    expect(onStrokesChange).toHaveBeenLastCalledWith([[{ x: 0.1, y: 0.1 }]]);
    fireEvent.click(screen.getByRole('button', { name: 'issueReport.shot.clear' }));
    expect(onStrokesChange).toHaveBeenLastCalledWith([]);
  });

  it('Done, Escape and the labelled close button all close and never clear the strokes', () => {
    const { onClose, onStrokesChange } = setup([[{ x: 0.1, y: 0.1 }]]);
    fireEvent.click(screen.getByTestId('issue-report-mark-done'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'issueReport.mark.close' }));
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onStrokesChange).not.toHaveBeenCalled();
  });

  it('StrictMode-safe release: the display canvas survives the dev double mount and is freed on a real unmount', () => {
    jest.useFakeTimers();
    try {
      const composed = canvas(1440, 900);
      const view = render(
        <StrictMode>
          <IssueReportMarkDialog open composed={composed} strokes={[]} onStrokesChange={jest.fn()} onClose={jest.fn()} />
        </StrictMode>,
      );
      const picture = screen.getByTestId('issue-report-mark-canvas') as HTMLCanvasElement;
      act(() => {
        jest.runAllTimers();
      });
      expect([picture.width, picture.height]).toEqual([1440, 900]);
      view.unmount();
      act(() => {
        jest.runAllTimers();
      });
      expect([picture.width, picture.height]).toEqual([0, 0]);
    } finally {
      jest.useRealTimers();
    }
  });
});
