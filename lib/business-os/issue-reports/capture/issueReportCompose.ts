// lib/business-os/issue-reports/capture/issueReportCompose.ts
//
// Business OS "Report an issue": the ONE picture that is both shown and sent
// (user side workplan BUSINESS_OS_ISSUE_REPORTING_SLICE_1_5_WORKPLAN.md D-18,
// G.7, H.4; SA OQ-S15; requirement SG-4, SG-9, SG-10).
//
//   - The base picture (already hidden or not, by the clone transform) and the
//     red strokes are drawn into one canvas: the strokes are baked into the
//     pixels, there is no separate layer (SG-4).
//   - Longest side at most 1,600 px (OQ-S15), never enlarged.
//   - The preview draws THIS canvas, and Send uploads THIS canvas's JPEG
//     (SG-10). JPEG only; at most 1 MB; one retry at a lower quality, then no
//     picture (`null`).
//
// Strokes are kept in picture coordinates from 0 to 1, so they survive the
// resize. Client-only, no network. No backslash appears in this file.

import {
  ISSUE_REPORT_SCREENSHOT_MAX_BYTES,
  ISSUE_REPORT_SCREENSHOT_MAX_SIDE,
} from '@/lib/business-os/issue-reports/issueReportScreenshotFile';

/** One point of a stroke, from 0 to 1 across the picture. */
export interface IssueReportStrokePoint {
  x: number;
  y: number;
}
export type IssueReportStroke = IssueReportStrokePoint[];

/** The red of the mockup's strokes. */
export const ISSUE_REPORT_STROKE_COLOUR = '#dc2626';

/** JPEG qualities: the first try, then the one retry (OQ-S15). */
export const ISSUE_REPORT_JPEG_QUALITIES = [0.85, 0.6] as const;

/** The upload size of a picture: longest side at most 1,600, never enlarged. */
export function issueReportComposeSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height, 1);
  const ratio = Math.min(1, ISSUE_REPORT_SCREENSHOT_MAX_SIDE / longest);
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

/** Creates a canvas; injectable for tests (jsdom has no canvas). */
export type IssueReportCanvasFactory = (width: number, height: number) => HTMLCanvasElement;

const browserCanvas: IssueReportCanvasFactory = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/** Base + strokes, at the upload size: the one composed picture. */
export function composeIssueReportPicture(
  base: HTMLCanvasElement,
  strokes: readonly IssueReportStroke[],
  makeCanvas: IssueReportCanvasFactory = browserCanvas,
): HTMLCanvasElement {
  const size = issueReportComposeSize(base.width, base.height);
  const out = makeCanvas(size.width, size.height);
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  // drawImage throws on a zero-sized canvas; the capture already refuses one,
  // this keeps the drawer alive if one ever gets through.
  if (!base.width || !base.height) return out;
  ctx.drawImage(base, 0, 0, size.width, size.height);
  if (strokes.length > 0) {
    ctx.strokeStyle = ISSUE_REPORT_STROKE_COLOUR;
    ctx.lineWidth = Math.max(3, Math.round(Math.max(size.width, size.height) / 400));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokes) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x * size.width, stroke[0].y * size.height);
      if (stroke.length === 1) ctx.lineTo(stroke[0].x * size.width + 0.01, stroke[0].y * size.height);
      for (const point of stroke.slice(1)) ctx.lineTo(point.x * size.width, point.y * size.height);
      ctx.stroke();
    }
  }
  return out;
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * The JPEG to upload, from the composed canvas: under 1 MB at 0.85, else one
 * retry at 0.6, else null (the report is sent without the picture). A browser
 * that silently returns another type is refused too.
 */
export async function issueReportJpeg(composed: HTMLCanvasElement): Promise<Blob | null> {
  for (const quality of ISSUE_REPORT_JPEG_QUALITIES) {
    const blob = await toJpeg(composed, quality);
    if (blob && blob.type === 'image/jpeg' && blob.size <= ISSUE_REPORT_SCREENSHOT_MAX_BYTES) return blob;
  }
  return null;
}
